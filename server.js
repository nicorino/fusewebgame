// server.js
const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// ---- Load board config ----
let boardConfig;

try {
  const configPath = path.join(__dirname, 'config', 'board.json');
  const file = fs.readFileSync(configPath, 'utf8');
  boardConfig = JSON.parse(file);
  console.log('Loaded board config from config/board.json');
} catch (err) {
  console.warn(
    'Could not load config/board.json, using fallback sample board. Error:',
    err.message
  );
  // Fallback board if no config file exists
  boardConfig = {
    title: 'Sample Jeopardy Board',
    categories: [
      {
        name: 'Science',
        questions: [
          {
            value: 100,
            question: 'What planet is known as the Red Planet?',
            answer: 'Mars'
          },
          {
            value: 200,
            question: 'What gas do plants primarily absorb for photosynthesis?',
            answer: 'Carbon dioxide'
          }
        ]
      },
      {
        name: 'Movies',
        questions: [
          {
            value: 100,
            question: 'Which movie features the quote "I\'ll be back"?',
            answer: 'The Terminator'
          },
          {
            value: 200,
            question: 'Who directed the movie "Inception"?',
            answer: 'Christopher Nolan'
          }
        ]
      }
    ]
  };
}

// ---- Express static files ----
app.use(express.static(path.join(__dirname, 'public')));

// ---- In-memory game state ----
const games = {};

// Deep copy helper for board so each game gets its own copy
function cloneBoardConfig() {
  return JSON.parse(JSON.stringify(boardConfig));
}

function createGame(roomCode, hostPassword) {
  games[roomCode] = {
    hostId: null,
    hostName: null,
    hostPassword: hostPassword || null,
    players: {}, // { socketId: { name, score } }
    board: cloneBoardConfig(),
    currentQuestion: null, // { categoryIndex, questionIndex, text, value, answered }
    buzzedBy: null, // socketId of player who buzzed first
    status: 'lobby', // 'lobby' | 'board' | 'question_active' | 'answering'
    lastAnswer: null // correct answer of the last question, for display
  };
}

// We don't want to send hostPassword to clients
function publicGameState(game) {
  const { hostPassword, ...rest } = game;
  return rest;
}

// ---- Socket.IO logic ----
io.on('connection', (socket) => {
  console.log('a user connected', socket.id);

  // Join a game as host or player
  socket.on('join_game', ({ roomCode, name, role, hostPassword }) => {
    if (!roomCode || !name || !role) {
      socket.emit('error_message', 'Missing room code, name or role.');
      return;
    }

    // Create game automatically when the first host joins
    if (!games[roomCode]) {
      if (role === 'host') {
        createGame(roomCode, hostPassword);
        console.log(`Created new game with room code ${roomCode}`);
      } else {
        socket.emit('error_message', 'Game does not exist. Wait for the host to create it.');
        return;
      }
    }

    const game = games[roomCode];

    if (role === 'host') {
      if (game.hostPassword && game.hostPassword !== hostPassword) {
        socket.emit('error_message', 'Invalid host password.');
        return;
      }
      game.hostId = socket.id;
      game.hostName = name;
      console.log(`Host ${name} joined game ${roomCode}`);
    } else {
      game.players[socket.id] = { name, score: 0 };
      console.log(`Player ${name} joined game ${roomCode}`);
    }

    socket.join(roomCode);
    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Host starts the game → board is shown
  socket.on('host_start_game', ({ roomCode }) => {
    const game = games[roomCode];
    if (!game || socket.id !== game.hostId) return;

    game.status = 'board';
    game.currentQuestion = null;
    game.buzzedBy = null;
    game.lastAnswer = null;

    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Host selects a tile (category + question index)
  socket.on('host_select_tile', ({ roomCode, categoryIndex, questionIndex }) => {
    const game = games[roomCode];
    if (!game || socket.id !== game.hostId) return;

    const category = game.board.categories[categoryIndex];
    const question = category?.questions[questionIndex];
    if (!question) return;
    if (question.asked) return; // already used

    game.currentQuestion = {
      categoryIndex,
      questionIndex,
      text: question.question,
      value: question.value || 100,
      answered: false
    };
    game.buzzedBy = null;
    game.status = 'question_active';

    // clear any previous revealed answer
    game.lastAnswer = null;

    io.to(roomCode).emit('question_selected', game.currentQuestion);
    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Player buzzes
  socket.on('player_buzz', ({ roomCode }) => {
    const game = games[roomCode];
    if (!game) return;

    if (game.status !== 'question_active') return;
    if (game.buzzedBy) return; // someone already buzzed
    if (!game.players[socket.id]) return; // must be a player

    const player = game.players[socket.id];

    game.buzzedBy = socket.id;
    game.status = 'answering';

    io.to(roomCode).emit('buzz_result', {
      socketId: socket.id,
      name: player.name
    });
    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Host resets buzzers (e.g. to let others buzz again)
  socket.on('host_reset_buzzers', ({ roomCode }) => {
    const game = games[roomCode];
    if (!game || socket.id !== game.hostId) return;

    game.buzzedBy = null;
    if (game.currentQuestion) {
      game.status = 'question_active';
    }

    io.to(roomCode).emit('buzzers_reset');
    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Host marks the answer of the buzzing player as correct/incorrect
  socket.on('host_mark_answer', ({ roomCode, socketId, correct }) => {
    const game = games[roomCode];
    if (!game || socket.id !== game.hostId) return;

    const currentQuestion = game.currentQuestion;
    if (!currentQuestion) return;

    const category = game.board.categories[currentQuestion.categoryIndex];
    const question = category?.questions[currentQuestion.questionIndex];
    if (!question) return;

    const value = question.value || 100;

    if (game.players[socketId]) {
      if (correct) {
        game.players[socketId].score += value;
      } else {
        game.players[socketId].score -= value;
      }
    }

    // mark question as used
    question.asked = true;
    currentQuestion.answered = true;

    // store the correct answer so clients can display it
    game.lastAnswer = question.answer || null;

    game.status = 'board';
    game.buzzedBy = null;

    // Note: we keep currentQuestion so the question text can still be shown
    // on the client alongside the revealed answer.

    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Host can manually adjust any player's score (+/-)
  socket.on('host_adjust_score', ({ roomCode, socketId, delta }) => {
    const game = games[roomCode];
    if (!game || socket.id !== game.hostId) return;
    if (!game.players[socketId]) return;

    game.players[socketId].score += delta;
    io.to(roomCode).emit('game_state', publicGameState(game));
  });

  // Handle disconnects
  socket.on('disconnect', () => {
    console.log('user disconnected', socket.id);

    for (const roomCode of Object.keys(games)) {
      const game = games[roomCode];

      if (!game) continue;

      // If a player disconnects
      if (game.players[socket.id]) {
        delete game.players[socket.id];
        io.to(roomCode).emit('game_state', publicGameState(game));
      }

      // If the host disconnects, end the game
      if (game.hostId === socket.id) {
        io.to(roomCode).emit('error_message', 'Host disconnected, game ended.');
        delete games[roomCode];
      }
    }
  });
});

// ---- Start server ----
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Jeopardy server listening on http://localhost:${PORT}`);
});
