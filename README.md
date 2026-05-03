Een chatbot waarmee je alles kunt vragen over Minecraft! Deze applicatie maakt gebruik van Azure OpenAI via een Node.js server en een client-side frontend gebouwd in HTML, CSS en JavaScript.
Functies

    Stel vragen League of legends en geef je summoner name, de bot haalt jouw stats op mbv de Riot API en geeft passend advies
    Chatgeschiedenis wordt opgeslagen en bijgehouden met rollen zoals systeem, mens en assistent.
    Streaming: antwoorden verschijnen woord voor woord.
    Gebruikt embeddings van een eigen document (LOL_data.txt)
    API-sleutels worden veilig opgeslagen in een .env bestand.


Installatie-instructies



Installeer de benodigde pakketten:

npm install

Maak een .env bestand aan:

GROQ_API_KEY=
TAVILY_API_KEY=
RIOT_API_KEY=
HUGGINGFACE_API_KEY=


Maak de vectorstore aan:

node --env-file=.env makeVector.js

Start de server+client:

npm run server
npm run dev

(op studio code: rightclick html - open live srv, en node server/server.js in terminal om te starten)

Open de client/index.html met Live Server of host de applicatie
