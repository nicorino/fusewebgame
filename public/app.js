// public/app.js

// Connect to Socket.IO
const socket = io();

// --- DOM ELEMENTS ---

// Join screen
const joinScreen = document.getElementById('join-screen');
const roomCodeInput = document.getElementById('roomCode');
const nameInput = document.getElementById('name');
const roleSelect = document.getElementById('role');
const hostPasswordInput = document.getElementById('hostPassword');
const joinBtn = document.getElementById('joinBtn');

// Game screen
const gameScreen = document.getElementById('game-screen');

const gameTitleEl = document.getElementById('gameTitle');
const boardEl = document.getElementById('board');

const statusDiv = document.getElementById('status');
const startGameBtn = document.getElementById('startGameBtn');

const questionTextEl = document.getElementById('questionText');
const buzzerBtn = document.getElementById('buzzerBtn');

const hostQuestionControls = document.getElementById('hostQuestionControls');
const resetBuzzersBtn = document.getElementById('resetBuzzersBtn');
const markCorrectBtn = document.getElementById('markCorrectBtn');
const markIncorrectBtn = document.getElementById('markIncorrectBtn');

const answerTextEl = document.getElementById('answerText');
const scoreTable = document.getElementById('scoreTable');

// --- Local client state ---
let roomCode = null;
let role = null;
let lastGameState = null;

// --- JOIN GAME ---
joinBtn.onclick = () => {
  const rc = roomCodeInput.value.trim();
  const nm = nameInput.value.trim();
  const rl = roleSelect.value;
  const hp = hostPasswordInput.value.trim();

  if (!rc || !nm) {
    alert("Please enter a room code and your name.");
    return;
  }

  roomCode = rc;
  role = rl;

  socket.emit("join_game", {
    roomCode: roomCode,
    name: nm,
    role: role,
    hostPassword: hp
  });
};

// --- HOST: Start game ---
startGameBtn.onclick = () => {
  if (!roomCode) return;
  socket.emit("host_start_game", { roomCode });
};

// --- PLAYER: Buzz ---
buzzerBtn.onclick = () => {
  if (!roomCode) return;
  socket.emit("player_buzz", { roomCode });
};

// --- HOST: Reset buzzers ---
resetBuzzersBtn.onclick = () => {
  if (!roomCode) return;
  socket.emit("host_reset_buzzers", { roomCode });
};

// --- HOST: Mark correct ---
markCorrectBtn.onclick = () => {
  if (!roomCode || !lastGameState || !lastGameState.buzzedBy) return;

  socket.emit("host_mark_answer", {
    roomCode,
    socketId: lastGameState.buzzedBy,
    correct: true
  });
};

// --- HOST: Mark incorrect ---
markIncorrectBtn.onclick = () => {
  if (!roomCode || !lastGameState || !lastGameState.buzzedBy) return;

  socket.emit("host_mark_answer", {
    roomCode,
    socketId: lastGameState.buzzedBy,
    correct: false
  });
};

// --- SOCKET EVENTS ---

// Main game state update
socket.on("game_state", (game) => {
  lastGameState = game;

  joinScreen.style.display = 'none';
  gameScreen.style.display = 'block';

  gameTitleEl.textContent = game.board?.title || "Game";

  statusDiv.textContent =
    "Players: " +
    Object.values(game.players)
      .map((p) => `${p.name} (${p.score})`)
      .join(", ");

  // Start button only for host, only in lobby
  startGameBtn.style.display =
    role === "host" && game.status === "lobby"
      ? "inline-block"
      : "none";

  renderBoard(game);
  renderQuestionArea(game);
  renderScores(game);
});

// Someone buzzed first
socket.on("buzz_result", ({ name }) => {
  statusDiv.textContent = `${name} buzzed first!`;
  buzzerBtn.disabled = true;
});

// Buzzers reset
socket.on("buzzers_reset", () => {
  statusDiv.textContent = "Buzzers reset.";
  buzzerBtn.disabled = false;
});

// Error from server
socket.on("error_message", (msg) => {
  alert(msg);
});

// --- RENDER FUNCTIONS ---

function renderBoard(game) {
  boardEl.innerHTML = "";

  if (!game.board || !game.board.categories) {
    boardEl.textContent = "No board loaded.";
    return;
  }

  if (game.status === "lobby") {
    boardEl.textContent = "Waiting for host to start the game…";
    return;
  }

  const categories = game.board.categories;
  const table = document.createElement("table");
  table.className = "boardTable";

  // Header with category names
  const headerRow = document.createElement("tr");
  categories.forEach((cat) => {
    const th = document.createElement("th");
    th.textContent = cat.name;
    headerRow.appendChild(th);
  });
  table.appendChild(headerRow);

  const maxQuestions = Math.max(
    ...categories.map((c) => c.questions.length)
  );

  // Rows of tiles
  for (let qi = 0; qi < maxQuestions; qi++) {
    const row = document.createElement("tr");

    categories.forEach((cat, ci) => {
      const td = document.createElement("td");
      const q = cat.questions[qi];

      if (q) {
        if (q.asked) {
          td.textContent = "";
          td.className = "asked";
        } else {
          td.textContent = q.value || "";
          td.className = "tile";

          const inQuestion =
            game.status === "question_active" ||
            game.status === "answering";

          if (role === "host" && !inQuestion) {
            td.style.cursor = "pointer";
            td.onclick = () => {
              socket.emit("host_select_tile", {
                roomCode,
                categoryIndex: ci,
                questionIndex: qi
              });
            };
          }
        }
      } else {
        td.textContent = "";
      }

      row.appendChild(td);
    });

    table.appendChild(row);
  }

  boardEl.appendChild(table);
}

function renderQuestionArea(game) {

  if (game.currentQuestion) {
    questionTextEl.textContent = game.currentQuestion.text || "";
  } else {
    questionTextEl.textContent = "";
  }

  // Show the correct answer if revealed
  if (game.lastAnswer) {
    answerTextEl.textContent = "Correct answer: " + game.lastAnswer;
  } else {
    answerTextEl.textContent = "";
  }

  // Player buzzer ONLY if question is active & no one buzzed yet
  const canBuzz =
    role === "player" &&
    game.status === "question_active" &&
    !game.buzzedBy;

  if (canBuzz) {
    buzzerBtn.style.display = "inline-block";
    buzzerBtn.disabled = false;
  } else {
    buzzerBtn.style.display = "none";
  }

  // Host controls always visible outside lobby
  if (role === "host" && game.status !== "lobby") {
    hostQuestionControls.style.display = "block";
  } else {
    hostQuestionControls.style.display = "none";
  }
}

function renderScores(game) {
  scoreTable.innerHTML = "";

  const header = document.createElement("tr");
  header.innerHTML =
    "<th>Player</th><th>Score</th>" +
    (role === "host" ? "<th>Adjust</th>" : "");
  scoreTable.appendChild(header);

  Object.entries(game.players).forEach(([id, p]) => {
    const tr = document.createElement("tr");

    // Highlight buzzing player
    if (game.buzzedBy === id) {
      tr.classList.add("buzzed-player");
    }

    const nameTd = document.createElement("td");
    const scoreTd = document.createElement("td");

    nameTd.textContent = p.name;
    scoreTd.textContent = p.score;

    tr.appendChild(nameTd);
    tr.appendChild(scoreTd);

    // Host score adjustments
    if (role === "host") {
      const adjustTd = document.createElement("td");

      const plusBtn = document.createElement("button");
      plusBtn.textContent = "+100";
      plusBtn.onclick = () => {
        socket.emit("host_adjust_score", {
          roomCode,
          socketId: id,
          delta: 100
        });
      };

      const minusBtn = document.createElement("button");
      minusBtn.textContent = "-100";
      minusBtn.onclick = () => {
        socket.emit("host_adjust_score", {
          roomCode,
          socketId: id,
          delta: -100
        });
      };

      adjustTd.appendChild(plusBtn);
      adjustTd.appendChild(minusBtn);
      tr.appendChild(adjustTd);
    }

    scoreTable.appendChild(tr);
  });
}
