import dotenv from 'dotenv'
import express from 'express'
import cors from 'cors'

import { ChatGroq } from "@langchain/groq";
import { TavilySearchResults } from "@langchain/community/tools/tavily_search"
import { createReactAgent } from "@langchain/langgraph/prebuilt"
import fs from 'fs'
import path from 'path'
import fetch from 'node-fetch'
import { tool } from "@langchain/core/tools"; 
import { z } from "zod"; 

import { TextLoader } from "langchain/document_loaders/fs/text";
import { RecursiveCharacterTextSplitter } from "langchain/text_splitter";
import { MemoryVectorStore } from "langchain/vectorstores/memory";
import { HuggingFaceInferenceEmbeddings } from "@langchain/community/embeddings/hf";
import { DirectoryLoader } from "langchain/document_loaders/fs/directory";
import { MemorySaver } from "@langchain/langgraph";

dotenv.config()
const app = express()
app.use(cors())
app.use(express.json())

// --- 1. MODEL SETUP ---
const model = new ChatGroq({
    temperature: 0.5,
    maxRetries: 2,
    apiKey: process.env.GROQ_API_KEY,
    model: "openai/gpt-oss-120b"
});

// --- 2. VECTOR DATABASE (DOCUMENTEN) ---
let vectorStore;

const initializeVectorDB = async () => {
    try {
        console.log("⏳ Documenten inladen en splitten voor RAG...");
        
        const loader = new DirectoryLoader("./data", {
            ".txt": (path) => new TextLoader(path),
        });
        const docs = await loader.load();

        const splitter = new RecursiveCharacterTextSplitter({
            chunkSize: 500,
            chunkOverlap: 50,
        });
        const splitDocs = await splitter.splitDocuments(docs);

        const embeddings = new HuggingFaceInferenceEmbeddings({
            apiKey: process.env.HUGGINGFACE_API_KEY,
        });
        
        vectorStore = await MemoryVectorStore.fromDocuments(splitDocs, embeddings);
        console.log(`✅ Vector Database klaar! ${splitDocs.length} stukjes tekst opgeslagen.`);
    } catch (error) {
        console.error("❌ Fout bij opzetten Vector DB:", error);
    }
};

initializeVectorDB();

// --- 3. TOOLS ---
const searchTool = new TavilySearchResults({
    apiKey: process.env.TAVILY_API_KEY,
    maxResults: 3
})

const riotTool = tool(
    async ({ input }) => {
        try {
            const apiKey = process.env.RIOT_API_KEY;
            const [gameName, tagLine] = input.split('#');
            
            if (!tagLine) return "FOUT: Formaat moet Naam#Tag zijn.";

            const accountRes = await fetch(
                `https://europe.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${gameName}/${tagLine}?api_key=${apiKey}`
            );
            
            if (accountRes.status === 401) return "FOUT: Riot API Key is verlopen.";
            if (accountRes.status === 404) return "FOUT: Speler niet gevonden.";
            
            const accountData = await accountRes.json();
            const puuid = accountData.puuid;

            const matchesRes = await fetch(
                `https://europe.api.riotgames.com/lol/match/v5/matches/by-puuid/${puuid}/ids?count=1&api_key=${apiKey}`
            );
            
            if (matchesRes.status === 403) return "FOUT: 403 Forbidden op matches.";
            
            const matchIds = await matchesRes.json();
            if (!matchIds || matchIds.length === 0) return "Geen recente matches gevonden.";

            const matchRes = await fetch(
                `https://europe.api.riotgames.com/lol/match/v5/matches/${matchIds[0]}?api_key=${apiKey}`
            );
            const matchDetail = await matchRes.json();

            const playerStats = matchDetail.info.participants.find(p => p.puuid === puuid);

            if (!playerStats) {
                return `De match is gevonden (${matchIds[0]}), maar we konden de speler niet in de match vinden.`;
            }

            const { championName, kills, deaths, assists, win } = playerStats;
            const matchResult = win ? "Gewonnen" : "Verloren";

            return `LIVE DATA: 
            Speler: ${gameName}#${tagLine}
            Game Mode: ${matchDetail.info.gameMode}
            Match ID: ${matchIds[0]}
            Champion: ${championName}
            KDA: ${kills} Kills, ${deaths} Assists
            Resultaat: ${matchResult}`;

        } catch (error) {
            return "Er ging iets mis bij het ophalen van de LIVE data.";
        }
    },
    {
        name: "get_league_match_history",
        description: "VERPLICHT GEBRUIKEN voor LIVE League of Legends stats. Input: 'Naam#Tag'.",
        schema: z.object({
            input: z.string().describe("De Riot ID inclusief #tagline")
        }),
    }
);

const tools = [searchTool, riotTool];
const memory = new MemorySaver();

// --- 4. SERVER ROUTES & AGENT ---
app.use(express.static('./client'))

app.get('/', (req, res) => {
    res.sendFile(path.resolve('./client/index.html'))
})

let maxTokens = 50000;
let remainingTokens = maxTokens;

app.post('/ask', async (req, res) => {
    try {
        // We vangen nu de sessionId op die de frontend meestuurt!
        const { messages, sessionId } = req.body;
        
        // De thread_id is nu uniek per bezoeker (50pt eis)
        const config = { configurable: { thread_id: sessionId || "default-session", recursionLimit: 50 } };
        const userQuestion = messages[messages.length - 1][1];
        
        // --- DOCUMENTEN ZOEKEN EN LOGGEN ---
        let localContext = "";
        if (vectorStore) {
            const retriever = vectorStore.asRetriever(3); 
            const relevantDocs = await retriever.invoke(userQuestion);
            
            if (relevantDocs.length > 0) {
                console.log("\n--- 🛡️ HEXTECH SCANNER: DOCUMENTEN CHECK ---");
                relevantDocs.forEach((doc, index) => {
                    console.log(`[Chunk ${index + 1}] 📄 Bronbestand: ${doc.metadata.source}`);
                    console.log(`   💡 Inhoud fragment: "${doc.pageContent.substring(0, 80)}..."`);
                    localContext += doc.pageContent + "\n\n";
                });
                console.log("-------------------------------------------\n");
            }
        }

        if (remainingTokens <= 0) {
            throw { status: 429, message: "Please try again in 5m." }; 
        }

        const modelWithTools = model.bindTools(tools);
        const agent = createReactAgent({
            llm: modelWithTools,
            tools: tools,
            checkpointSaver: memory, 
        });

        const result = await agent.invoke(
            {
                messages: [
                    { 
                        role: "system", 
                        content: `Je bent een epische League of Legends gids. Praat alsof je in de game zit. Zet belangrijke begrippen tussen **sterretjes** om ze nadruk te geven. Houd de antwoorden ALTIJD echt kortbondig, niet langer dan nodig, max 6 zinnen. Context: ${localContext}` 
                    },
                    { role: "user", content: userQuestion }
                ]
            },
            config
        );

        const lastMessage = result.messages[result.messages.length - 1];
        const finalContent = lastMessage.content;
        
        // --- TOOLS UITLEZEN (50pt eis) ---
        const toolNames = result.messages
            .filter(m => m.tool_calls && m.tool_calls.length > 0)
            .flatMap(m => m.tool_calls.map(tc => tc.name))
            .join(", ");

        if (toolNames) console.log(`🛠️ TOOLS GEBRUIKT: ${toolNames}`);

        // --- TOKENS BEREKENEN ---
        const tokensUsed = lastMessage.usage_metadata?.total_tokens || 0;
        remainingTokens = Math.max(0, remainingTokens - tokensUsed);

        // --- STREAM STRING BOUWEN ---
        const streamText = finalContent + `|TOOLS_USED:${toolNames || "Geen"}|MESSAGE_COST:${tokensUsed}|REMAINING_TOKENS:${remainingTokens}|COOLDOWN:Klaar|`;

        res.setHeader('Content-Type', 'text/plain');
        const words = streamText.split(" ");
        for (const word of words) {
            res.write(word + " ");
            await new Promise(r => setTimeout(r, 20)); 
        }
        res.end();

    } catch (err) {
        console.error('Error in /ask:', err);
        
        if (err.status === 429 || err.code === 'rate_limit_exceeded' || err.lc_error_code === 'MODEL_RATE_LIMIT') {
            const match = err.message.match(/Please try again in ([0-9ms.]+)\./);
            const waitTime = match ? match[1] : "een paar minuten";
            
            remainingTokens = 0;
            const errorStream = `Ik ben Out Of Mana (OOM)! Mijn abilities staan op cooldown. |TOOLS_USED:Geen|MESSAGE_COST:0|REMAINING_TOKENS:0|COOLDOWN:${waitTime}|`;
            
            res.setHeader('Content-Type', 'text/plain');
            res.write(errorStream);
            res.end();
            return;
        }

        res.status(500).send("Er ging iets mis in de server.");
    }
});

app.listen(3000, () => console.log(`🚀 Server running on http://localhost:3000`));