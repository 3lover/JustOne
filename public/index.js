// we import the protocol, which contains methods of sending and recieving messages using binary
import {decodePacket, encodePacket} from "./clientProtocol.js";

let kicktarget = 0;

if (localStorage.getItem("playername")) document.getElementById("playernameinput").value = localStorage.getItem("playername");
document.getElementById("playernameinput").addEventListener("change", function(e) {
    localStorage.setItem("playername", document.getElementById("playernameinput").value);
});
if (localStorage.getItem("lobbycode")) document.getElementById("lobbycodeinput").value = localStorage.getItem("lobbycode");
document.getElementById("lobbycodeinput").addEventListener("change", function(e) {
    localStorage.setItem("lobbycode", document.getElementById("lobbycodeinput").value);
});

// our protocol is stored in a json file, so we use async fetching to retrieve it for use
let protocol = null;
async function fetchProtocol() {
    protocol = await (await fetch("./json/protocol.json")).json();
}
await fetchProtocol();

function toggleCorrectness() {
    document.getElementById("markcorrectpopup").classList.remove("hidden");
}

function resetInputs() {
    readyState = 1;
    document.getElementById("wordsubmit").classList.remove("wordsubmitreadystate");
    document.getElementById("wordsubmit").innerText = "Submit";
    while (document.getElementById("hintholder").children.length > 0) {
        document.getElementById("hintholder").lastChild.remove();
    }
    document.getElementById("wordinput").disabled = false;
    document.getElementById("wordinput").value = "";
    document.getElementById("wordinput").classList.remove("correctlyguessed", "incorrectlyguessed");
    document.getElementById("wordinput").removeEventListener("mousedown", toggleCorrectness);
    document.getElementById("wordinput").placeholder = "Type Your Hint";
    document.getElementById("wordsubmit").disabled = false;
    document.getElementById("wordsubmit").classList.remove("nextcardstyle");

    document.getElementById("removewordpopup").classList.add("hidden");
    document.getElementById("markcorrectpopup").classList.add("hidden");
    document.getElementById("kickwindow").classList.add("hidden");

    document.getElementById("removewordholdertext").innerText = `Click on a word to remove it`;
}

// the class used to instantiate our websocket connection, holding our events and how to handle server data
class Socket {
    constructor() {
        this.socket = null;
        this.connected = false;
        this.pingsocket = false;
        this.ping = 0;
        this.beatwait = new Date().getTime();
        this.awaiting = 0;
    }

    // attempts to form a connection with the websocket server (wss), if one doesn't already exist
    connect() {
        if (this.socket !== null) return;
        console.log("attempting to connect")
        this.socket = new WebSocket("wss://" + location.host + "/wss");
        //this.socket = new WebSocket("ws://" + location.host + "/wss");
        this.socket.binaryType = "arraybuffer";
        this.socket.onopen = () => this.open();
        this.socket.onmessage = (data) => this.message(data);
        this.socket.onerror = (error) => this.error(error);
        this.socket.onclose = (reason) => this.close(reason);
        setTimeout(() => {this.heartbeat()}, 1000);
    }

    // heartbeats the server, to ensure we are actually connected to the lobby. If this fails
    // if this fails, we ask if user wants to attempt to reconnect to the lobby, and if that fails, reload
    heartbeat() {
        if (this.awaiting > 3) {
            document.getElementById("disconnectedpopup").classList.remove("hidden");
            this.disconnect();
            console.log("disconnecting socket due to heartattack");
            return;
        }
        if (this.awaiting >= 1) document.getElementById("waitingSpinner").classList.remove("hidden");
        this.beatwait = new Date().getTime();
        this.awaiting++;
        socket.talk(encodePacket([protocol.server.heartbeat], ["int8"]));
        setTimeout(() => {this.heartbeat();}, 1000);
    }

    // breaks an existing connection, and sends a close event while removing the socket
    disconnect() {
        if (this.socket === null) return;
        this.socket.close();
        this.socket = null;
        this.connected = false;
    }

    // takes in a constructed binary packet, and sends it to the wss where it decodes the data
    talk(data) {
        if (this.socket === null) return;
        if (this.socket.readyState === 1) this.socket.send(data);
        else setTimeout(() => { this.talk(data) }, 100);
    }

    // when we recieve an encoded packet, we decode it based on the header and execute the appropriate steps
    message(packet) {
        if (this.pingsocket) return;
        let reader = new DataView(packet.data);
        
        switch (reader.getInt8(0)) {
            // the server has confirmed our connection. Log it and toggle our connection status
            case protocol.client.connected: {
                console.log(`Connection confirmed by server on port "${location.host}"`);
                this.connected = true;
                break;
            }
            // our confirmation of a successful host/join
            case protocol.client.lobbyJoined: {
                const d = decodePacket(reader, ["int8", "string", "int8"]);
                console.log(`Lobby ${d[2] ? "hosted" : "joined"} with code ${d[1]}`);
                document.getElementById("findlobbybutton").disabled = true;
                document.getElementById("frontpage").classList.add("hidden");
                document.getElementById("gamepage").classList.remove("hidden");
                document.getElementById("startgamepopup").classList.remove("hidden");
                break;
            }
            // updates the game with all the relevant information
            case protocol.client.update: {
                const d = decodePacket(reader, [
                    "int8", // header
                    "repeat", "string", "string", "int8", "int8", "int8", "int8", "int8", "int8", "int8", "end", // player data
                    "int8", "int8", "string", "int8", "string", // lobby data
                    "repeat", "string", "end", // card history
                    "repeat", "string", "end", // hints
                ]);

                // the player list
                while (document.getElementById("playerlist").children.length > 0) {
                    document.getElementById("playerlist").lastChild.remove();
                }
                for (let i = 0; i < d[1].length; i += 9) {
                    let holder = document.createElement("div");
                    holder.classList.add("playerholder", "center");
                    holder.innerText = d[1][i + 0];
                    if (d[1][i + 2]) {
                        holder.innerText += " 👁";
                        holder.style.color = "var(--grey)";
                    }
                    if (d[1][i + 5]) {
                        holder.innerText += " ☆";
                    }
                    if (d[1][i + 6]) {
                        holder.style.color = "var(--purple)";
                    }
                    if (d[1][i + 4]) {
                        holder.innerText += " ?";
                        holder.style.color = "var(--red)";
                    }
                    holder.addEventListener("click", function(e) {
                        document.getElementById("kickwindow").classList.remove("hidden");
                        kicktarget = i/7;
                    });
                    document.getElementById("playerlist").appendChild(holder);
                }
                document.getElementById("lobbycodeholder").innerText = `Code: ${document.getElementById("lobbycodeinput").value}`;
                document.getElementById("scoreholder").innerText = `Score: ${d[2]}/${d[3]}`;

                // check the game phase for what we show
                switch (d[5]) {
                    // waiting in lobby
                    case 0: {
                        console.log("lobby phase");
                        resetInputs();
                        
                        document.getElementById("startgamepopup").classList.remove("hidden");

                        for (let i = 0; i < d[1].length; i += 9) {
                            if (!d[1][i + 6]) continue;
                            if (d[1][i + 5]) {
                                document.getElementById("startgametext").innerText = "Click to start the game";
                                document.getElementById("startgamebutton").disabled = false;
                            } else {
                                document.getElementById("startgametext").innerText = "Waiting For Host";
                                document.getElementById("startgamebutton").disabled = true;
                            }
                        }
                        break;
                    }
                    // removing words
                    case 1: {
                        console.log("removing phase")
                        resetInputs();

                        document.getElementById("wordholder").innerHTML = `???`;
                        document.getElementById("wordinput").classList.add("hidden");
                        document.getElementById("wordsubmit").classList.add("hidden");
                        document.getElementById("startgamepopup").classList.add("hidden");
                        let guessor = "An Unknown Player";
                        let remover = "An Unknown Player";
                        for (let i = 0; i < d[1].length; i += 9) {
                            if (d[1][i + 4]) guessor = i;
                            if (d[1][i + 8]) remover = i;
                            if (!d[1][i + 6]) continue;
                            if (d[1][i + 8]) {
                                document.getElementById("removewordpopup").classList.remove("hidden");
                            }
                        }
                        document.getElementById("infoholder").innerText = `${d[1][guessor]} is guessing\n${d[1][remover]} is currently removing a word`;
                        break;
                    }
                    // writing
                    case 2: {
                        console.log("writing phase");
                        document.getElementById("startgamepopup").classList.add("hidden");
                        document.getElementById("removewordpopup").classList.add("hidden");
                        let waiting = [];
                        for (let i = 0; i < d[1].length; i += 9) {
                            if (d[1][i + 3]) waiting.push(i);
                            if (d[1][i + 4]) document.getElementById("infoholder").innerText = `${d[1][i + 0]} is guessing\n`;
                            if (!d[1][i + 6]) continue;
                            if (d[1][i + 4]) {
                                document.getElementById("wordinput").classList.add("hidden");
                                document.getElementById("wordsubmit").classList.add("hidden");
                            } else {
                                document.getElementById("wordholder").innerText = d[4];
                                document.getElementById("wordinput").classList.remove("hidden");
                                document.getElementById("wordsubmit").classList.remove("hidden");
                            }
                        }
                        document.getElementById("infoholder").innerText = `Waiting on ${waiting.length} writers`;
                        while (document.getElementById("hintholder").children.length > 0) {
                            document.getElementById("hintholder").lastChild.remove();
                        }
                        for (let i of waiting) {
                            let holder = document.createElement("div");
                            holder.classList.add("hintbox", "center");
                            holder.innerHTML = d[1][i];
                            document.getElementById("hintholder").appendChild(holder);
                        }
                        break;
                    }
                    // filtering
                    case 3: {
                        console.log("removal phase");
                        let guessor = null;
                        let filterer = null;
                        while (document.getElementById("hintholder").children.length > 0) {
                            document.getElementById("hintholder").lastChild.remove();
                        }
                        for (let i = 0; i < d[1].length; i += 9) {
                            if (d[1][i + 4]) guessor = i;
                            if (d[1][i + 7]) filterer = i;
                            if (!d[1][i + 6]) continue;
                            if (d[1][i + 4]) continue;

                            document.getElementById("removewordpopup").classList.remove("hidden");
                            while (document.getElementById("removewordholder").children.length > 1) {
                                document.getElementById("removewordholder").lastChild.remove();
                            }
                            for (let c = 0; c < d[8].length; c += 2) {
                                let holder = document.createElement("div");
                                holder.classList.add(d[8][c][0] === "!" ? "removedword" : "unremovedword");
                                holder.innerText = d[8][c].substring(1);
                                holder.title = d[8][c + 1];
                                holder.addEventListener("click", function(e) {
                                    socket.talk(encodePacket([protocol.server.removeClue, d[8][c]], ["int8", "string"]));
                                });
                                document.getElementById("removewordholder").appendChild(holder);
                            }
                            if (d[1][i + 7]) {
                                let holder = document.createElement("div");
                                holder.classList.add("finishedremovingbutton");
                                holder.innerText = "Send Clues";
                                holder.addEventListener("click", function(e) {
                                    socket.talk(encodePacket([protocol.server.sendClues], ["int8"]));
                                });
                                document.getElementById("removewordholder").appendChild(holder);
                            }
                        }
                        document.getElementById("infoholder").innerText = `${d[1][guessor]} is guessing\n${d[1][filterer]} is filtering the words`;
                        document.getElementById("removewordholdertext").innerText = `${d[1][filterer]} is filtering words`;
                        break;
                    }
                    // guessing
                    case 4: {
                        console.log("guessing phase");
                        document.getElementById("wordinput").classList.remove("hidden");
                        document.getElementById("wordsubmit").classList.remove("hidden");
                        document.getElementById("removewordpopup").classList.add("hidden");
                        document.getElementById("wordinput").placeholder = "Type Your Guess";
                        for (let i = 0; i < d[1].length; i += 9) {
                            if (d[1][i + 4]) document.getElementById("infoholder").innerText = `${d[1][i + 0]} is guessing`;
                            if (!d[1][i + 6]) continue;
                            if (d[1][i + 4]) {
                            } else {
                                document.getElementById("wordinput").disabled = true;
                                document.getElementById("wordsubmit").disabled = true;
                            }
                        }
                        while (document.getElementById("hintholder").children.length > 0) {
                            document.getElementById("hintholder").lastChild.remove();
                        }
                        for (let i = 0; i < d[8].length; i += 2) {
                            let holder = document.createElement("div");
                            holder.classList.add("hintbox", "center");
                            holder.innerHTML = `<span class="hintname">${d[8][i + 1]}</span><br>${d[8][i + 0].substring(1)}`;
                            if (d[8][i + 0].includes("Xremoved")) {
                                holder.style.color = "red";
                                holder.innerHTML = `<span class="hintname">${d[8][i + 1]}</span><br>X`;
                            }
                            document.getElementById("hintholder").appendChild(holder);
                        }
                        break;
                    }
                    // wrap up
                    case 5: {
                        console.log("final phase");
                        document.getElementById("infoholder").innerText = `The game is over\n`;

                        if (d[6] === d[4]) {
                            document.getElementById("infoholder").innerText += `The guessor guessed correctly.`;
                            document.getElementById("wordinput").classList.add("correctlyguessed");
                        }
                        else {
                            document.getElementById("infoholder").innerText += `The guessor guessed incorrectly.`;
                            document.getElementById("wordinput").classList.add("incorrectlyguessed");
                        }
                        document.getElementById("infoholder").innerText += ` (Press Esc to end the game as host)`;

                        while (document.getElementById("hintholder").children.length > 0) {
                            document.getElementById("hintholder").lastChild.remove();
                        }
                        for (let i = 0; i < d[8].length; i += 2) {
                            let holder = document.createElement("div");
                            holder.classList.add("hintbox", "center");
                            holder.innerHTML = `<span class="hintname">${d[8][i + 1]}</span><br>${d[8][i + 0].substring(1)}`;
                            if (d[8][i + 0].includes("Xremoved")) {
                                holder.style.color = "red";
                                holder.innerHTML = `<span class="hintname">${d[8][i + 1]}</span><br>${d[8][i + 0].substring(9)}`;
                            }
                            document.getElementById("hintholder").appendChild(holder);
                        }

                        document.getElementById("wordholder").innerText = d[4];
                        document.getElementById("wordinput").value = d[6];
                        document.getElementById("wordinput").addEventListener("mousedown", toggleCorrectness);
                        document.getElementById("wordinput").disabled = false;
                        document.getElementById("wordsubmit").disabled = false;
                        document.getElementById("wordsubmit").innerText = "Next Card";
                        document.getElementById("wordsubmit").classList.add("nextcardstyle");
                        break;
                    }
                    // game ended
                    case 99: {
                        console.log("game ended");
                        document.getElementById("endgameanalysis").classList.remove("hidden");
                        let prompts = [];
                        prompts.push(`The game has ended!`, 1);
                        prompts.push(`\nYour group's final score was:`, 0);
                        prompts.push(`${d[2]}/${d[3]}`, 1);
                        let percentage = Math.round(100 * d[2]/d[3] * 100)/100;
                        prompts.push(`Or a grade of ${percentage}%`, 0);
                        prompts.push(`\nYour final ranking is:`, 0);
                        if (percentage === 100) {
                            prompts.push(`Perfect!`, 1);
                            let possibilities = [
                                `Just do that every time and you'll be set.`,
                                `Did you cheat or something?`,
                                `Why are you celebrating, even a stopped clock is right twice a day.`,
                                `You did it, you mastered the art of basic communication! Now try reading a book or something.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else if (percentage >= 85) {
                            prompts.push(`Good`, 1);
                            let possibilities = [
                                `I'd say you did good, but I don't like to encourage mediocrity.`,
                                `I guess we can't all be perfect.`,
                                `You did ok I guess, but next time maybe try not getting any wrong.`,
                                `It looks like you might be ready to try some big kid words next time.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else if (percentage >= 70) {
                            prompts.push(`Fine`, 1);
                            // example
                            let possibilities = [
                                `Most people try to get as many right as possible, but I hope you guys had fun doing whatever the hell that was instead.`,
                                `Try harder next time and you might even be able to do better!`,
                                `I'm not going to lie to you, which makes this akward because you kinda sucked.`,
                                `You got a passing grade, at least so long as you are a 'Cs get degrees' type of person.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else if (percentage >= 55) {
                            prompts.push(`Ok`, 1);
                            let possibilities = [
                                `If it was up to me you wouldn't even get a participation award, but I guess you tried your 'best'.`,
                                `Maybe you should play something simpler like Chutes and Ladders or Candy Land next time.`,
                                `Keep in mind the target audience of this game is literate people.`,
                                `I'd explain how bad you guys did, but based on what I just saw you wouldn't understand.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else if (percentage >= 40) {
                            prompts.push(`Bad`, 1);
                            let possibilities = [
                                `If the group is only as strong as its weakest link, your group is missing a link.`,
                                `That was a complete trainwreck, maybe it is time to throw in the towel?`,
                                `It might be a good idea to actually know the rules if you choose to play again.`,
                                `I've seen better performances from children playing recorders.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else if (percentage >= 20) {
                            prompts.push(`Trash`, 1);
                            let possibilities = [
                                `I'd say something sarcastic, but I don't think I could embarass you any more than you just did yourselves.`,
                                `You couldn't waterboard this game out of me.`,
                                `What you just did is like getting a 20% on a True or False test.`,
                                `Most toddlers have better diction than you guys.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        } else {
                            prompts.push(`Absolutely Trashed`, 1);
                            let possibilities = [
                                `I couldn't score that low if I tried.`,
                                `Wow, you really trashed that one up huh?`,
                                `Ending the game was probably a good idea, because holy smokes that was sad to watch.`,
                                `I'd say good game, but you guys didn't do anything good the entire game.`
                            ];
                            prompts.push(possibilities[Math.floor(possibilities.length * Math.random())], 0);
                        }

                        prompts.push(`\nHere were your words for this game:`, 0);
                        for (let hist of d[7]) {
                            prompts.push(`${hist}`, 2);
                        }

                        for (let i = 0; i < prompts.length; i += 2) {
                            let elm = document.createElement("p");
                            elm.classList.add("endgameholder");
                            if (prompts[i + 1] !== 0) elm.classList.add("bold2");
                            if (prompts[i][0] === "-") elm.style.color = "var(--red)";
                            if (prompts[i + 1] === 2) elm.innerText = prompts[i].substring(1);
                            else elm.innerText = prompts[i];
                            document.getElementById("endgameanalysis").appendChild(elm);
                        }
                        console.log(prompts);
                        break;
                    }
                }
                break;
            }
            // prompts a player to remove a card option
            case protocol.client.removeCard: {
                const d = decodePacket(reader, ["int8", "repeat", "string", "end"]);
                document.getElementById("removewordpopup").classList.remove("hidden");
                while (document.getElementById("removewordholder").children.length > 1) {
                    document.getElementById("removewordholder").lastChild.remove();
                }
                for (let word of d[1]) {
                    let holder = document.createElement("div");
                    holder.classList.add("removableword");
                    holder.innerText = word;
                    holder.addEventListener("click", function(e) {
                        socket.talk(encodePacket([protocol.server.cardRemoved, word], ["int8", "string"]));
                        document.getElementById("removewordpopup").classList.add("hidden");
                    });
                    document.getElementById("removewordholder").appendChild(holder);
                }
                break;
            }
            // tells a player they've been kicked
            case protocol.client.kicked: {
                document.getElementById("disconnectedpopup").classList.remove("hidden");
                break;
            }
            // a successful heartbeat, reset our beat. I use 3s for my heartbeats, this is arbitrary though
            case protocol.client.heartbeat: {
                this.ping = new Date().getTime() - this.beatwait;
                this.awaiting = 0;
                break;
            }
            // the server has sent an unknown packet header, due to some error. Log the header of the packet for troubleshooting
            default: {
                console.log(`An unknown code has been recieved: ${reader.getInt8(0)}`);
                break;
            }
        }
    }

    // when we complete a handshake with the wss, we log a quick confirmation
    open() {
        if (!this.pingsocket) console.log("Socket connected");
    }

    // in the case of an error, we directly log the recieved error
    error(error) {
        console.error(error);
    }

    // in the case of the server closing us while still connected, we log the reason and disconnect
    close(reason) {
        if (!this.pingsocket) {
            console.log(`Socket closed for reason:`);
            console.log(reason);
        }
        this.disconnect();
    }
}

// instantiate a socket connection that can be connected and disconnected at will
let socket = new Socket();
socket.connect();

let readyState = 1;
document.getElementById("wordsubmit").addEventListener("click", function(e) {
    readyState *= -1;
    if (readyState === 1) {
        document.getElementById("wordsubmit").classList.remove("wordsubmitreadystate");
        if (!document.getElementById("wordsubmit").classList.contains("nextcardstyle")){
            document.getElementById("wordsubmit").innerText = "Submit";
        }
        socket.talk(encodePacket([protocol.server.submitClue, "", 1], ["int8", "string", "int8"]));
    }
    else {
        document.getElementById("wordsubmit").classList.add("wordsubmitreadystate");
        if (!document.getElementById("wordsubmit").classList.contains("nextcardstyle")){
            document.getElementById("wordsubmit").innerText = "Unsubmit";
        }
        socket.talk(encodePacket([protocol.server.submitClue, document.getElementById("wordinput").value, 0], ["int8", "string", "int8"]));
    }
});
document.getElementById("findlobbybutton").addEventListener("click", function(e) {
    if (document.getElementById("playernameinput").value === "") {
        alert("Please give yourself a name");
        return;
    }
    if (document.getElementById("lobbycodeinput").value === "") {
        alert("Please give the lobby a code");
        return;
    }
    socket.talk(encodePacket(
        [protocol.server.createLobby, document.getElementById("lobbycodeinput").value, document.getElementById("playernameinput").value],
        ["int8", "string", "string"]
    ));
});
document.getElementById("startgamebutton").addEventListener("click", function(e) {
    socket.talk(encodePacket(
        [protocol.server.startGame],
        ["int8"]
    ));
});
document.getElementById("cancelkickbutton").addEventListener("click", function(e) {
    document.getElementById("kickwindow").classList.add("hidden");
});
document.getElementById("kickbutton").addEventListener("click", function(e) {
    document.getElementById("kickwindow").classList.add("hidden");
    socket.talk(encodePacket([protocol.server.kickPlayer, kicktarget], ["int8", "int8"]));
});
document.getElementById("markcorrectbutton").addEventListener("click", function(e) {
    document.getElementById("markcorrectpopup").classList.add("hidden");
    socket.talk(encodePacket([protocol.server.markCorrect], ["int8"]));
});
document.getElementById("cancelmarkcorrectbutton").addEventListener("click", function(e) {
    document.getElementById("markcorrectpopup").classList.add("hidden");
});

document.getElementById("wordinput").addEventListener("input", function(e) {
    if (document.getElementById("wordinput").value.indexOf(" ") !== -1) {
        document.getElementById("wordinput").classList.add("invalid");
        document.getElementById("wordinput").title = "Spaces are typically not allowed!";
    } else {
        document.getElementById("wordinput").classList.remove("invalid");
        document.getElementById("wordinput").title = "";
    }
});

document.addEventListener("keydown", function(e) {
    if (e.key === "Escape") {
        socket.talk(encodePacket([protocol.server.endGame], ["int8"]));
        console.log("sent");
    }

    if (e.key === "Enter") {
        document.getElementById("wordsubmit").click();
    }
});

// for our render hosting, we need to do this to keep the project active
function pingRender() {
    let pingsocket = new Socket();
    pingsocket.connect();
    pingsocket.pingsocket = true;
    setTimeout(function(e) {
        pingsocket.disconnect();
        pingsocket = null;
    }, 1000);
}
setInterval(pingRender, 5 * 60 * 1000);

//document.getElementById("playernameinput").value = `Player ${Math.round(Math.random() * 100) / 100}`