const WS_URL = 'wss://304-game-backend.jamiezue-365.workers.dev'; 
let ws;
let myName = '';
let myRoomId = '';
let isSelectingTrump = false;
let wasTrumpRevealed = false; 

function joinGame() {
    myName = document.getElementById('playerName').value;
    myRoomId = document.getElementById('roomId').value;
    
    if (!myName || !myRoomId) return alert("Please enter a name and a Room ID");
    
    const joinBtn = document.querySelector('.btn.primary');
    joinBtn.innerText = "Connecting..."; joinBtn.disabled = true;

    ws = new WebSocket(WS_URL);
    ws.onopen = () => {
        document.getElementById('login-screen').classList.remove('active');
        document.getElementById('game-screen').classList.add('active'); 
        ws.send(JSON.stringify({ type: 'join', name: myName, roomId: myRoomId }));
    };
    ws.onerror = () => { alert("Failed to connect to server!"); joinBtn.innerText = "Join Table"; joinBtn.disabled = false; };
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'state') updateGameState(data.state);
        else if (data.type === 'winner') showWinner(data.winner);
        else if (data.type === 'chat') displayChat(data.sender, data.message);
    };
}

function requestAI() { ws.send(JSON.stringify({ type: 'addAI' })); }
function getSuitColor(suit) { return (suit === 'H' || suit === 'D') ? 'red' : 'black'; }
function getSuitSymbol(suit) { return { 'H': '♥', 'D': '♦', 'C': '♣', 'S': '♠' }[suit]; }

function updateGameState(state) {
    document.getElementById('team1-score').innerText = state.teams.team1;
    document.getElementById('team2-score').innerText = state.teams.team2;
    
    let bidText = state.highestBid.player ? `${state.highestBid.amount} (${state.highestBid.player})` : "None";
    
    if (state.gamePhase === 'playing' || state.gamePhase === 'trick_end') {
        if (state.trumpRevealed) {
            bidText += ` 🔓 (Trump: <span class="${getSuitColor(state.trump.suit)}">${getSuitSymbol(state.trump.suit)}</span>)`;
        } else {
            bidText += ` 🔒 (Trump Hidden)`;
        }
    }
    document.getElementById('highest-bid').innerHTML = bidText;

    if (state.players.length === 4) {
        document.getElementById('turn-display').innerText = (state.gamePhase === 'bidding') ? "Phase: Bidding War" : 
            (state.gamePhase === 'trick_end' ? "Evaluating Trick..." : `Turn: ${state.players[state.currentTurnIndex].name}`);
    }

    const positions = ['p1', 'p2', 'p3', 'p4'];
    let myIndex = state.players.findIndex(p => p.name === myName);
    let displayOrder = myIndex !== -1 ? [0,1,2,3].map(i => state.players[(myIndex + i) % 4]) : state.players;

    displayOrder.forEach((player, i) => {
        if(!player) return;
        const seat = document.getElementById(positions[i]);
        const avatar = seat.querySelector('.avatar');
        const isPassed = state.passedPlayers && state.passedPlayers.includes(player.name);
        avatar.innerText = `${player.name} (T${player.team})${isPassed ? ' - Pass' : ''}`;
        
        if (state.gamePhase === 'playing' && state.players[state.currentTurnIndex].name === player.name) avatar.classList.add('active-turn');
        else avatar.classList.remove('active-turn');

        const cardContainer = seat.querySelector('.cards-container');
        cardContainer.innerHTML = ''; 

        if (player.hand) {
            player.hand.forEach(card => {
                const cardDiv = document.createElement('div');
                cardDiv.classList.add('card', getSuitColor(card.suit));
                if (player.name === myName) {
                    cardDiv.innerHTML = `<span class="card-rank">${card.rank}</span><span class="card-suit">${getSuitSymbol(card.suit)}</span>`;
                    cardDiv.onclick = () => handleCardClick(card, state);
                } else {
                    cardDiv.style.background = 'repeating-linear-gradient(45deg, #0b3d91, #0b3d91 10px, #1a5276 10px, #1a5276 20px)';
                }
                cardContainer.appendChild(cardDiv);
            });
        }
    });

    const justRevealed = state.trumpRevealed && !wasTrumpRevealed;
    const centerArea = document.getElementById('center-cards');
    centerArea.innerHTML = '<div class="logo-faded" id="table-logo">304</div>';
    
    state.centerCards.forEach((play, index) => {
        const cardDiv = document.createElement('div');
        if (play.isFaceDown) {
            cardDiv.classList.add('card');
            cardDiv.style.background = 'repeating-linear-gradient(45deg, #0b3d91, #0b3d91 10px, #1a5276 10px, #1a5276 20px)';
        } else {
            cardDiv.classList.add('card', getSuitColor(play.card.suit));
            cardDiv.innerHTML = `<span class="card-rank">${play.card.rank}</span><span class="card-suit">${getSuitSymbol(play.card.suit)}</span>`;
            
            if (play.isXRay) {
                cardDiv.classList.add('xray-reveal');
            } else if (justRevealed) {
                cardDiv.classList.add('flip-reveal');
                cardDiv.style.animationDelay = `${index * 0.15}s`; 
            }
        }
        centerArea.appendChild(cardDiv);
    });

    if(state.gamePhase !== 'trick_end') wasTrumpRevealed = state.trumpRevealed;

    const hasPassed = state.passedPlayers && state.passedPlayers.includes(myName);
    const isBiddingPhase = state.gamePhase === 'bidding';
    const isWinner = state.passedPlayers && state.passedPlayers.length === 3 && state.highestBid.player === myName;

    const biddingPanel = document.querySelector('.bidding-panel');
    if (isBiddingPhase || isWinner) {
        biddingPanel.style.display = 'block';
        
        // --- Populate Selectable Bid Amount ---
        if (isBiddingPhase && !hasPassed && !isWinner) {
            const bidSelect = document.getElementById('bidAmount');
            const currentAmount = state.highestBid.amount || 40;
            const minBid = Math.max(50, currentAmount + 10);
            
            if (bidSelect.options.length === 0 || parseInt(bidSelect.options[0].value) !== minBid) {
                bidSelect.innerHTML = '';
                for (let i = minBid; i <= 304; i += 10) {
                    const opt = document.createElement('option');
                    opt.value = i;
                    opt.innerText = i;
                    bidSelect.appendChild(opt);
                }
            }
        }

        document.getElementById('bidAmount').style.display = (!hasPassed && !isWinner) ? 'block' : 'none';
        document.getElementById('place-bid-btn').style.display = (!hasPassed && !isWinner) ? 'block' : 'none';
        document.getElementById('pass-bid-btn').style.display = (!hasPassed && !isWinner) ? 'block' : 'none';
        document.getElementById('close-bid-btn').style.display = isWinner ? 'block' : 'none';
    } else {
        biddingPanel.style.display = 'none';
    }
    document.getElementById('ai-btn').style.display = (state.players.length > 0 && state.players.length < 4) ? 'block' : 'none';
}

function handleCardClick(card, state) {
    if (isSelectingTrump) {
        ws.send(JSON.stringify({ type: 'setTrump', name: myName, card: card }));
        isSelectingTrump = false;
    } else if (state.gamePhase === 'playing') {
        const isMyTurn = state.players[state.currentTurnIndex].name === myName;
        if (isMyTurn) {
            const myPlayer = state.players.find(p => p.name === myName);
            
            if (state.leadSuit && card.suit !== state.leadSuit) {
                const hasLeadSuit = myPlayer.hand.some(c => c.suit === state.leadSuit);
                
                if (hasLeadSuit) {
                    alert("Illegal Move! You must follow the lead suit (" + getSuitSymbol(state.leadSuit) + ") if you have it.");
                    return;
                }
                
                const isBidder = state.highestBid.player === myName;
                if (isBidder && !state.trumpRevealed && card.suit === state.trump.suit) {
                    if (card.rank !== state.trump.card.rank) {
                        alert("Rule Check: As the Bidder, you MUST use your selected indicator card for your first face-down Trump play!");
                        return;
                    }
                }
            }
            ws.send(JSON.stringify({ type: 'playCard', name: myName, card: card }));
        } else alert("It is not your turn!");
    }
}

function placeBid() {
    const amount = parseInt(document.getElementById('bidAmount').value);
    if (amount >= 50 && amount <= 304) ws.send(JSON.stringify({ type: 'bid', name: myName, amount: amount }));
}
function passBid() { ws.send(JSON.stringify({ type: 'passBid', name: myName })); }
function startTrumpSelection() {
    isSelectingTrump = true;
    document.getElementById('close-bid-btn').style.display = 'none';
    alert("You won the bid! Click a card in your hand to set the secret Trump.");
}

function showWinner(team) {
    document.getElementById('winner-screen').style.display = 'flex';
    document.getElementById('winner-text').innerText = `${team} Wins!`;
}

function sendChat() {
    const input = document.getElementById('chatInput');
    const msg = input.value.trim();
    if (msg !== '') {
        ws.send(JSON.stringify({ type: 'chat', name: myName, message: msg }));
        input.value = '';
    }
}

function displayChat(sender, msg) {
    const chatBox = document.getElementById('chat-messages');
    if (msg.includes('trump-reveal-alert')) {
        chatBox.innerHTML += `<div style="margin-bottom: 10px;">${msg}</div>`;
    } else {
        const isSystem = sender === "SYSTEM";
        const color = isSystem ? '#ffcc00' : '#00ffcc';
        chatBox.innerHTML += `<div style="margin-bottom: 5px;"><strong style="color: ${color};">${sender}:</strong> ${msg}</div>`;
    }
    chatBox.scrollTop = chatBox.scrollHeight;
}