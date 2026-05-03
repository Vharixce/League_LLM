const form = document.getElementById("chat-form");
const field = document.getElementById("field");
const button = document.querySelector("#chat-form button"); 
const conversationEl = document.getElementById("conversation");
const tokenValueEl = document.getElementById("token-value");
const cooldownValueEl = document.getElementById("cooldown-value");
const messages = [];

// Genereer een unieke ID voor deze gebruiker/tabblad (50pt eis)
const sessionId = "session-" + Math.random().toString(36).substr(2, 9);

form.addEventListener("submit", askQuestion);

startConversation();

async function startConversation() {
    messages.push(["bot", "Welcome to Summoner's Rift! Hoe kan ik je **gameplan** verbeteren vandaag? Als je mij jouw Naam#tag geeft, kan ik je passend adviseren op basis van je stats!"]);
    renderConversation();
}

// Markdown parser
function formatBoldText(text) {
    return text.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
}

async function askQuestion(e) {
    e.preventDefault();
    const userText = field.value;
    
    // Voeg bericht toe en maak het invulveld leeg
    messages.push(["human", userText]); 
    field.value = ""; 
    
    // Zet de interface op cooldown
    field.disabled = true;
    button.disabled = true;
    button.textContent = "Channeling...";

    renderConversation();

    const res = await fetch("http://localhost:3000/ask", {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "application/json" },
        // Stuur de unieke sessionId mee naar de backend!
        body: JSON.stringify({ messages: messages, sessionId: sessionId })
    });

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let done = false;
    let text = '';
    let cleanText = '';
    
    let currentTools = "Geen";
    let currentMessageCost = 0; 

    while (!done) {
        const { value, done: readerDone } = await reader.read();
        done = readerDone;
        text += decoder.decode(value, { stream: true });

        // Pak alle verborgen datablokken eruit
        if (text.includes("|TOOLS_USED:")) {
            const parts = text.split("|TOOLS_USED:");
            cleanText = parts[0];
            
            const toolParts = parts[1].split("|MESSAGE_COST:");
            currentTools = toolParts[0].trim();
            
            const tokenParts = toolParts[1].split("|REMAINING_TOKENS:");
            currentMessageCost = tokenParts[0].trim();
            
            const cooldownParts = tokenParts[1].split("|COOLDOWN:");
            const remTokens = cooldownParts[0].trim();
            const cdTime = cooldownParts[1].replace("|", "").trim();
            
            // UI Updaten
            tokenValueEl.textContent = remTokens;
            cooldownValueEl.textContent = cdTime;

            renderConversationStreaming(cleanText);
        } else {
            renderConversationStreaming(text);
        }
    }

    // Sla het AI bericht, de tokens én de gebruikte tools op
    messages.push(["bot", cleanText || text, currentMessageCost, currentTools]);
    
    // Haal de cooldown eraf
    field.disabled = false;
    button.disabled = false;
    button.textContent = "Cast";
    field.focus();
    renderConversation(); 
}

function renderConversation() {
    conversationEl.innerHTML = "";
    // We lezen nu [speaker, text, cost, tools] uit
    messages.forEach(([speaker, text, cost, tools]) => {
        const container = document.createElement("div");
        container.className = `message-wrapper ${speaker}`;
        
        const p = document.createElement("p");
        p.innerHTML = formatBoldText(text);
        p.className = speaker;
        container.appendChild(p);

        // Als het de bot is, bouwen we de extra info-tags eronder
        if (speaker === "bot") {
            const infoDiv = document.createElement("div");
            infoDiv.className = "bot-info-container";
            
            // Toon de tool tag (als er een tool gebruikt is)
            if (tools && tools !== "Geen") {
                const toolSpan = document.createElement("small");
                toolSpan.className = "tool-tag";
                toolSpan.textContent = `🛠️ Active tool: ${tools}`;
                infoDiv.appendChild(toolSpan);
            }

            // Toon de token cost tag (als die bekend is)
            if (cost !== undefined) {
                const costSpan = document.createElement("small");
                costSpan.className = "token-cost-tag";
                costSpan.textContent = `Mana cost: ${cost} tokens`;
                infoDiv.appendChild(costSpan);
            }

            container.appendChild(infoDiv);
        }

        conversationEl.appendChild(container);
    });
    conversationEl.scrollTop = conversationEl.scrollHeight;
}

function renderConversationStreaming(text) {
    const lastWrapper = conversationEl.lastElementChild;
    if (lastWrapper && lastWrapper.classList.contains('bot')) {
        const p = lastWrapper.querySelector('p');
        p.innerHTML = formatBoldText(text);
    } else {
        const container = document.createElement("div");
        container.className = "message-wrapper bot";
        const p = document.createElement("p");
        p.className = "bot";
        p.innerHTML = formatBoldText(text);
        container.appendChild(p);
        conversationEl.appendChild(container);
    }
    conversationEl.scrollTop = conversationEl.scrollHeight;
}