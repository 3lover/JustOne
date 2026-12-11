// the requirements to connect and create an https websocket server (wss)
const fs = require('fs');
const http = require('http');
const https = require('https');
const privateKey = fs.readFileSync("./security/localhost-key.pem");
const certificate = fs.readFileSync("./security/localhost.pem");
const WebSocket = require("express-ws");
const express = require('express');
const compression = require("compression");
const cors = require("cors");
const app = express();

// allows us to use our modules for packet coding, protocol headers, and utility functions
const protocol = require("./public/json/protocol.json");
const p = require("./serverProtocol");
let sortedWordArray = require("./words").words;

// the player class
class Player {
    constructor(socket, name) {
        this.socket = socket;
        this.name = name;
        this.color = "#ff0000";
        this.clue = "";
        this.spectator = true;
        this.waiting = false;
        this.guessor = false;
        this.host = false;
        this.lobby = null;
        this.clueFilterer = false;
        this.removingOption = false;
    }
}

// the class of our Lobby, which will hold players and the current word/state
class Lobby {
    static lobbies = [];

    constructor(code, hostingPlayer) {
        this.code = code;
        this.host = hostingPlayer;
        this.players = [hostingPlayer];
        this.waitingPlayers = [];
        this.currentCard = "";
        this.cardHistory = [];
        this.points = 0;
        this.cardsRemaining = 0;
        this.cardOptions = [];
        this.gamePhase = 0;
        this.removingPlayers = [];
        this.hints = [];
        this.playerIndex = 0;
        this.correctGuess = true;
        hostingPlayer.socket.talk(p.encodePacket([protocol.client.lobbyJoined, this.code, 1], ["int8", "string", "int8"]));
        this.updateState();
        console.log(`${hostingPlayer.name} created a new lobby with code ${this.code}. There are ${Lobby.lobbies.length + 1} open lobbies now`);
    }

    static findCode(code, joiningPlayer) {
        for (let i = 0; i < Lobby.lobbies.length; i++) {
            if (Lobby.lobbies[i].code !== code) continue;
            Lobby.lobbies[i].addPlayer(joiningPlayer);
            return true;
        }
        return false;
    }

    addPlayer(joiningPlayer) {
        this.waitingPlayers.push(joiningPlayer);
        joiningPlayer.socket.talk(p.encodePacket([protocol.client.lobbyJoined, this.code, 0], ["int8", "string", "int8"]));
        console.log(`${joiningPlayer.name} join the lobby with code ${this.code}`);
        this.updateState();
    }

    kickPlayer(player) {
        console.log("attempting to remove");
        if (this.waitingPlayers.indexOf(player) !== -1) {
            // if it is a spectator we do it quick and easy, in and out
            this.waitingPlayers.splice(this.waitingPlayers.indexOf(player), 1);
            player.socket.talk(p.encodePacket([protocol.client.kicked], ["int8"]))
            player.lobby = null;
            this.updateState();
            return;
        }
        if (this.players.indexOf(player) == -1) return;

        // remove their player instance and rub it in their face
        player.socket.talk(p.encodePacket([protocol.client.kicked], ["int8"]))
        this.players.splice(this.players.indexOf(player), 1);
        player.lobby = null;

        // if the player was the host or guessor, we just reset no matter what
        if (player.host || (player.guessor && this.gamePhase !== 5)) {
            if (player.host && this.players.length > 0) this.players[Math.floor(this.players.length * Math.random())].host = true;
            this.reset();
        } else {
            switch (this.gamePhase) {
                // we handle kicking players differently depending on the current state of the game
                // if the lobby is in a waiting state, we just ignore it and stay in phase 0
                case 0:
                    this.reset();
                    break;
                // if the lobby is in a choosing state (phase 1), replace them if they need to remove
                case 1:
                    let sub = -1;
                    for (let safety = 0; safety < 99; safety++) {
                        sub = Math.floor(Math.random() * this.players.length);
                        if (!this.players[sub].guessor) break;
                    }
                    if (player.removingOption) {
                        this.removingPlayers.push(this.players[sub]);
                        this.removeOption();
                    } else for (let i = 0; i < this.removingPlayers.length; i++) {
                        if (this.removingPlayers[i] === player) {
                            console.log("a player who needs to remove left, replacing them");
                            this.removingPlayers[i] = this.players[sub];
                        }
                    }
                    break;
                // if the lobby is in a writing state (phase 2), we only need to start removal if they were the last writer
                case 2:
                    let stillWaiting = false;
                    for (let i of this.players) if (i.waiting) stillWaiting = true;
                    if (!stillWaiting) this.startRemoval();
                    break;
                // in any other state, we don't need to do anything, everything handles itself
            }

            // if the player was the clue filterer, choose a new one
            if (player.clueFilterer) {
                let newFiltererAssigned = false;
                for (let i = 0; i < this.players.length; i++) {
                    if (this.players[i].guessor) continue;
                    this.players[i].clueFilterer = true;
                    newFiltererAssigned = true;
                }
                if (!newFiltererAssigned) {
                    console.log("Couldn't find a new clue filterer, returning to the waiting room");
                    this.reset();
                }
            }
        }

        console.log(`player with name ${player.name} kicked!`);
        if (this.players.length === 0) {
            Lobby.lobbies.splice(Lobby.lobbies.indexOf(this));
            console.log(`Lobby with code ${this.code} deleted`);
            return;
        }
        this.updateState();
    }

    markCorrect() {
        if (this.correctGuess) return;
        if (this.gamePhase !== 5) return;
        this.points++;
        this.correctGuess = true;
        this.updateState();
    }

    reset() {
        this.gamePhase = 0;
        this.currentCard = "";
        this.cardOptions = [];
        this.hints = [];
        this.finalGuess = "";
        this.players = this.players.concat(this.waitingPlayers);
        this.waitingPlayers = [];
        this.correctGuess = true;
        for (let player of this.players) {
            player.spectator = false;
            player.waiting = false;
            player.guessor = false;
            player.clueFilterer = false;
            player.removingOption = false;
            player.clue = "";
        }
    }

    startGame() {
        this.reset();
        if (this.players.length < 2) {
            this.updateState();
            return;
        }
        this.gamePhase = 1;
        for (let i = 0; i < this.players.length; i++) this.cardOptions.push(sortedWordArray[Math.floor(Math.random() * sortedWordArray.length)]);
        this.removingPlayers = [...this.players];
        this.playerIndex++;
        if (this.playerIndex >= this.players.length) this.playerIndex = 0;
        this.guessor = this.removingPlayers.splice(this.playerIndex, 1)[0];
        this.guessor.guessor = true;
        if (this.playerIndex + 1 < this.players.length) this.players[this.playerIndex + 1].clueFilterer = true;
        else this.players[0].clueFilterer = true;
        this.removeOption();
    }

    startWriting() {
        if (this.gamePhase !== 1) return;
        this.currentCard = this.cardOptions[0];
        this.gamePhase = 2;
        for (let player of this.players) {
            if (player.guessor) continue;
            player.waiting = true;
        }
        console.log("writing phase")
        this.updateState();
    }

    startRemoval() {
        console.log("removal phase");
        if (this.gamePhase !== 2) return;
        this.gamePhase = 3;
        this.hints = [];
        for (let player of this.players) {
            if (player.guessor) continue;
            let addWord = true;
            for (let i = 0; i < this.hints.length; i += 2) {
                if (this.hints[i].substring(1).toLowerCase() == player.clue.toLowerCase()) {
                    this.hints[i] = "!" + this.hints[i].substring(1);
                    addWord = false;
                }
            }
            this.hints.push((addWord ? "-" : "!") + player.clue, player.name);
        }
        console.log(`sending out ${JSON.stringify(this.hints)}`);
        this.updateState();
    }

    startGuessing() {
        console.log("guessing phase");
        if (this.gamePhase !== 3) return;
        this.gamePhase = 4;
        for (let i = this.hints.length - 1; i >= 0; i -= 2) {
            if (this.hints[i - 1][0] === "!") this.hints[i - 1] = `-Xremoved${this.hints[i - 1].substring(1)}`;
        }
        console.log(this.hints);
        this.updateState();
    }

    removeOption(removedWord) {
        if (this.gamePhase !== 1) return;
        console.log(`remaining options: ${this.cardOptions}`)
        console.log(`remaining removers:`);
        for (let i of this.removingPlayers) console.log(i.name);
        if (removedWord !== undefined) {
            if (this.cardOptions.indexOf(removedWord) !== -1) this.cardOptions.splice(this.cardOptions.indexOf(removedWord), 1);
            else {
                console.log(`Attempted to remove a word (${removedWord}) which could not be found.`);
                console.log("the game has been sent to a waiting state.");
                this.reset();
                this.updateState();
                return;
            }
        }
        if (this.cardOptions.length <= 1) {
            this.startWriting();
            return;
        }
        if (this.removingPlayers.length <= 0) {
            console.log("expended all players, yet words remain, so something went wrong.");
            console.log("the game has been sent to a waiting state.");
            this.reset();
            this.updateState();
            return;
        }

        let remover = this.removingPlayers.splice(Math.floor(this.removingPlayers.length * Math.random()), 1)[0];
        for (let i of this.players) i.removingOption = false;
        remover.removingOption = true;
        console.log(`${remover.name} is removing a word`)
        let data = [protocol.client.removeCard];
        data.push(this.cardOptions.length);
        for (let word of this.cardOptions) data.push(word);
        data.push(0);
        remover.socket.talk(p.encodePacket(data, ["int8", "repeat", "string", "end"]));
        this.updateState();
    }

    submitGuess(guess) {
        console.log("guess submitted, the game is over");
        this.gamePhase = 5;
        if (guess === this.currentCard) {
            this.points++;
            this.cardHistory.push("+" + this.currentCard);
        } else {
            this.correctGuess = false;
            this.cardHistory.push("-" + this.currentCard);
        }
        this.cardsRemaining++;
        this.finalGuess = guess;
        this.updateState();
    }

    submitClue(player, clue, takeback) {
        if (this.gamePhase === 5 && player.host) this.startGame();
        if (this.gamePhase === 4) this.submitGuess(clue);
        if (this.gamePhase !== 2) return;
        for (let i of this.players) {
            if (player !== i) continue;
            if (takeback) {
                i.waiting = true;
                i.clue = "";
                console.log(`${i.name} unsubmitted their clue`);
            } else {
                i.waiting = false;
                i.clue = clue;
                console.log(`${i.name} submitted the clue ${clue}`);
            }
        }
        let stillWaiting = false;
        for (let i of this.players) {
            if (i.waiting) stillWaiting = true;
        }
        if (!stillWaiting) this.startRemoval();
        else this.updateState();
    }

    toggleClue(clue) {
        if (this.gamePhase !== 3) return;
        for (let i = 0; i < this.hints.length; i += 2) {
            if (clue !== this.hints[i]) continue;
            this.hints[this.hints.indexOf(clue)] = this.hints[i][0] == "!" ? `-${this.hints[i].substring(1)}` : `!${this.hints[i].substring(1)}`;
            console.log(`${this.hints[i].substring(1)} has been toggled`);
        }
        this.updateState();
    }

    updateState() {
        for (let player of this.players.concat(this.waitingPlayers)) {
            let data = [protocol.client.update];

            data.push(this.players.length + this.waitingPlayers.length);
            for (let i of this.players) {
                data.push(i.name);
                data.push(i.color);
                data.push(i.spectator ? 1 : 0);
                data.push(i.waiting ? 1 : 0);
                data.push(i.guessor ? 1 : 0);
                data.push(i.host ? 1 : 0);
                data.push(i === player ? 1 : 0);
                data.push(i.clueFilterer ? 1 : 0);
                data.push(i.removingOption ? 1 : 0);
                i.lobby = this;
            }
            for (let i of this.waitingPlayers) {
                data.push(i.name);
                data.push(i.color);
                data.push(i.spectator ? 1 : 0);
                data.push(i.waiting ? 1 : 0);
                data.push(i.guessor ? 1 : 0);
                data.push(i.host ? 1 : 0);
                data.push(i === player ? 1 : 0);
                data.push(i.clueFilterer ? 1 : 0);
                data.push(i.removingOption ? 1 : 0);
                i.lobby = this;
            }
            data.push(0);

            data.push(this.points);
            data.push(this.cardsRemaining);
            data.push(this.currentCard);
            data.push(this.gamePhase);
            data.push(this.finalGuess);

            data.push(this.cardHistory.length);
            for (let card of this.cardHistory) data.push(card);
            data.push(0);

            data.push(this.hints.length);
            for (let clue of this.hints) data.push(clue);
            data.push(0);

            player.socket.talk(p.encodePacket(
                data,
                [
                    "int8", // header
                    "repeat", "string", "string", "int8", "int8", "int8", "int8", "int8", "int8", "int8", "end", // player data
                    "int8", "int8", "string", "int8", "string", // lobby data
                    "repeat", "string", "end", // card history
                    "repeat", "string", "end", // hints
                ]
            ));
        }
        if (this.gamePhase === 99) {
            this.reset();
            for (let player of this.players) this.kickPlayer(player);
            console.log("game ended, removed all players");
        }
    }
}

// defines our websocket which connects to clients to share data
const sockets = {
    tally: 1,
    clients: [],
    class: class {
        // when a new socket is created increase our socket counrt by 1, and assign it that unique id
        constructor(socket, request) {
            this.id = sockets.tally++;

            this.socket = socket;
            this.playerInstance = null;
            this.request = request;
            this.socket.binaryType = "arraybuffer";

            socket.onerror = error => this.error(error);
            socket.onclose = reason => this.close(reason);
            socket.onmessage = data => this.message(data);
        }

        // when we recieve an encoded packet from the client, decode and handle it here
        message(packet) {
            let reader = new DataView(packet.data);

            switch (reader.getInt8(0)) {
                case protocol.server.createLobby: {
                    const d = p.decodePacket(reader, ["int8", "string", "string"]);
                    this.playerInstance = new Player(this, d[2]);
                    if (Lobby.findCode(d[1], this.playerInstance)) break;
                    this.playerInstance.host = true;
                    Lobby.lobbies.push(new Lobby(d[1], this.playerInstance));
                    break;
                }
                // starts the game in the applicable lobby
                case protocol.server.startGame: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.host) break;
                    this.playerInstance.lobby.startGame();
                    break;
                }
                // when a player submits their removal choice, we pass it to the next person in line
                case protocol.server.cardRemoved: {
                    if (!this.playerInstance) break;
                    const d = p.decodePacket(reader, ["int8", "string"]);
                    this.playerInstance.lobby.removeOption(d[1]);
                    break;
                }
                // submitting a clue for the word
                case protocol.server.submitClue: {
                    if (!this.playerInstance) break;
                    const d = p.decodePacket(reader, ["int8", "string", "int8"]);
                    this.playerInstance.lobby.submitClue(this.playerInstance, d[1], !!d[2]);
                    break;
                }
                // removing a duplicated word
                case protocol.server.removeClue: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.clueFilterer) break;
                    const d = p.decodePacket(reader, ["int8", "string"]);
                    this.playerInstance.lobby.toggleClue(d[1]);
                    break;
                }
                // begin the guessing phase
                case protocol.server.sendClues: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.clueFilterer) break;
                    this.playerInstance.lobby.startGuessing();
                    break;
                }
                // begin the guessing phase
                case protocol.server.markCorrect: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.host) break;
                    this.playerInstance.lobby.markCorrect();
                    break;
                }
                // kicks player
                case protocol.server.kickPlayer: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.host) break;
                    const d = p.decodePacket(reader, ["int8", "int8"]);
                    if (!this.playerInstance.lobby.players[d[1]]) break;
                    this.playerInstance.lobby.kickPlayer(this.playerInstance.lobby.players[d[1]]);
                    break;
                }
                // end the game
                case protocol.server.endGame: {
                    if (!this.playerInstance) break;
                    if (!this.playerInstance.host) break;
                    if (!this.playerInstance.lobby || this.playerInstance.lobby.gamePhase !== 5) break;
                    this.playerInstance.lobby.gamePhase = 99;
                    this.playerInstance.lobby.updateState();
                    break;
                }
                // heartbeat back to the client like a good little server
                case protocol.server.heartbeat: {
                    this.talk(p.encodePacket([protocol.client.heartbeat], ["int8"]));
                    break;
                }
                // if an unknown packet header is found, log the header for potential troubleshooting
                default: {
                    console.log(`An unknown code has been recieved: ${reader.getInt8(0)}`);
                    break;
                }
            }
        }

        // if the socket is closed or disconnected, find the player and remove it from the lobby
        close() {
            if (this.playerInstance && this.playerInstance.lobby) {
                this.playerInstance.lobby.kickPlayer(this.playerInstance);
            }
            this.playerInstance = null;
            let myIndex = sockets.clients.indexOf(this);
            if (myIndex >= 0) sockets.clients.splice(myIndex, 1);
            this.socket.close();
        }

        // sends an encoded binary packet to the client, where the information will be decoded
        talk(data) {
            if (this.socket.readyState === 1) this.socket.send(data, { binary: true });
        }

        // in the case of an error, throws the error for troubleshooting
        error(error) {
            throw error;
        }

        // kicks a socket, and provides a reason for the kick after closing the port
        kick(reason) {

        }
    },

    // whenever a new connection attempt is identified, we log and verify the connection, and create a socket for the player
    connect(socket, request) {
        console.log(`Socket ${sockets.tally} has connected. Active sockets: ${sockets.clients.length + 1}`);
        let connectingSocket = new sockets.class(socket, request);
        sockets.clients.push(connectingSocket);
        connectingSocket.talk(p.encodePacket([protocol.client.connected], ["int8"]));
    }
}

// uses our credentials to create an https server
const credentials = { key: privateKey, cert: certificate };

app.use(express.static("public"));
app.get("/", (req, res) => {
    res.sendFile(__dirname + "public/index.html");
});

const httpServer = http.createServer(app);
const httpsServer = https.createServer(credentials, app);
WebSocket(app, httpsServer);

app.ws("/wss", sockets.connect);

httpServer.listen(8080);
httpsServer.listen(8443, () => {
    console.log("Server running on port 8443")
});
const site = ((port, connect) => {
    WebSocket(app);
    
    app.ws("/ws", connect);
    
    app.use(compression());
    //app.use(minify());
    app.use(cors());
    app.use(express.static("public"));
    app.use(express.json());
    
    app.listen(port, () => console.log("Express is now active on port %s", port));
    return (directory, callback) => app.get(directory, callback);
  })(3000, sockets.connect);
  
  app.use(express.static("public"));
  app.get("/", (req, res) => {
      res.sendFile(__dirname + "/public/index.html");
  });