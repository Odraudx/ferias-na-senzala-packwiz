// Natal no Spawn - Minecraft Java 1.21.1 / NeoForge / KubeJS 2101.7.2
// Comandos exclusivos para OP: /natalmusic volume <0-100>, status, start, stop, restart
// A faixa e um som posicional mono, emitido de X=-264, Y=65, Z=776.

var NATAL_MUSIC_X = -264;
var NATAL_MUSIC_Y = 65;
var NATAL_MUSIC_Z = 776;
var NATAL_MUSIC_RADIUS = 96;
// /playsound volume 6 controla o alcance de transmissao: 16 * 6 = 96 blocos.
// A intensidade real e controlada pelo campo "volume" de cada evento em sounds.json.
var NATAL_MUSIC_COMMAND_VOLUME = 6.0;
// Duracao de referencia do album: 51:23. Substitua pelo valor exato retornado por ffprobe
// para o arquivo OGG que sera instalado. A verificacao do reinicio ocorre a cada 1 segundo.
var NATAL_TRACK_DURATION_SECONDS = 3083;
var NATAL_TRACK_DURATION_TICKS = Math.ceil(NATAL_TRACK_DURATION_SECONDS * 20);

// Estado temporario mantido enquanto o script estiver carregado.
var NATAL_MUSIC_RUNTIME = { activePlayers: {}, tickCounter: 0 };

function natalMusicEventId(volume) {
  var safeVolume = Math.max(1, Math.min(100, Math.round(Number(volume) || 1)));
  var suffix = safeVolume < 10 ? '00' + safeVolume : (safeVolume < 100 ? '0' + safeVolume : '' + safeVolume);
  return 'natal:christmas_' + suffix;
}

function natalMusicEnsureData(server) {
  var data = server.persistentData;
  if (!data.getBoolean('natal_music_initialized')) {
    data.putInt('natal_music_volume', 60);
    data.putBoolean('natal_music_enabled', true);
    data.putBoolean('natal_music_initialized', true);
  }
}

function natalMusicStop(server, playerName, volume) {
  var safeVolume = Math.round(Number(volume) || 0);
  if (safeVolume <= 0) return;
  server.runCommandSilent('stopsound ' + playerName + ' record ' + natalMusicEventId(safeVolume));
}

function natalMusicPlay(server, playerName, volume) {
  var safeVolume = Math.round(Number(volume) || 0);
  if (safeVolume <= 0) return;
  server.runCommandSilent(
    'playsound ' + natalMusicEventId(safeVolume) + ' record ' + playerName + ' ' +
    NATAL_MUSIC_X + ' ' + NATAL_MUSIC_Y + ' ' + NATAL_MUSIC_Z + ' ' +
    NATAL_MUSIC_COMMAND_VOLUME + ' 1 0'
  );
}

function natalMusicRestartActive(server, newVolume) {
  var active = NATAL_MUSIC_RUNTIME.activePlayers;
  Object.keys(active).forEach(function (id) {
    var state = active[id];
    natalMusicStop(server, state.name, state.volume);
    if (newVolume > 0) natalMusicPlay(server, state.name, newVolume);
    state.elapsedTicks = 0;
    state.volume = newVolume;
  });
}

ServerEvents.basicCommand('natalmusic', function (event) {
  var server = event.server;
  natalMusicEnsureData(server);
  var data = server.persistentData;
  var args = String(event.input || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  var action = args[0] || 'status';
  var currentVolume = data.getInt('natal_music_volume');
  var enabled = data.getBoolean('natal_music_enabled');

  if (action === 'volume') {
    if (args.length !== 2 || !/^\d{1,3}$/.test(args[1])) {
      event.respond('Uso: /natalmusic volume <0-100>');
      return;
    }

    var requestedVolume = Number(args[1]);
    if (requestedVolume < 0 || requestedVolume > 100) {
      event.respond('O volume precisa estar entre 0 e 100.');
      return;
    }

    if (requestedVolume === currentVolume) {
      event.respond('O volume global ja esta em ' + requestedVolume + '%.');
      return;
    }

    data.putInt('natal_music_volume', requestedVolume);
    if (enabled) {
      natalMusicRestartActive(server, requestedVolume);
      event.respond('Volume global alterado para ' + requestedVolume + '%. A faixa dos jogadores na area foi reiniciada para aplicar o novo volume.');
    } else {
      event.respond('Volume global salvo em ' + requestedVolume + '%. A musica esta desativada; o novo volume sera usado quando for ativada.');
    }
    return;
  }

  if (action === 'status') {
    event.respond(
      'Musica natalina: ' + (enabled ? 'ativada' : 'desativada') +
      ' | Volume global: ' + currentVolume + '%' +
      ' | Emissor: ' + NATAL_MUSIC_X + ' ' + NATAL_MUSIC_Y + ' ' + NATAL_MUSIC_Z +
      ' | Alcance: ' + NATAL_MUSIC_RADIUS + ' blocos.'
    );
    return;
  }

  if (action === 'stop') {
    var playersToStop = NATAL_MUSIC_RUNTIME.activePlayers;
    Object.keys(playersToStop).forEach(function (id) {
      var state = playersToStop[id];
      natalMusicStop(server, state.name, state.volume);
    });
    NATAL_MUSIC_RUNTIME.activePlayers = {};
    data.putBoolean('natal_music_enabled', false);
    event.respond('Musica natalina desativada para todos os jogadores.');
    return;
  }

  if (action === 'start') {
    if (!enabled) {
      NATAL_MUSIC_RUNTIME.activePlayers = {};
      data.putBoolean('natal_music_enabled', true);
      event.respond('Musica natalina ativada. Ela comecara para quem estiver dentro da area sonora.');
    } else {
      event.respond('A musica natalina ja esta ativada.');
    }
    return;
  }

  if (action === 'restart') {
    if (!enabled) {
      event.respond('A musica esta desativada. Use /natalmusic start antes de reiniciar.');
      return;
    }
    natalMusicRestartActive(server, currentVolume);
    event.respond('Musica reiniciada para os jogadores atualmente dentro da area sonora.');
    return;
  }

  event.respond('Comandos: /natalmusic volume <0-100> | status | start | stop | restart');
});

// Verifica a posicao uma vez por segundo para evitar executar logica desnecessaria a cada tick.
ServerEvents.tick(function (event) {
  NATAL_MUSIC_RUNTIME.tickCounter++;
  if (NATAL_MUSIC_RUNTIME.tickCounter % 20 !== 0) return;

  var server = event.server;
  natalMusicEnsureData(server);
  var data = server.persistentData;
  var enabled = data.getBoolean('natal_music_enabled');
  var volume = data.getInt('natal_music_volume');
  var active = NATAL_MUSIC_RUNTIME.activePlayers;
  var online = {};

  server.players.forEach(function (player) {
    var id = String(player.uuid);
    var name = String(player.username);
    online[id] = true;

    // LevelKJS expõe .overworld como booleano; evita comparar wrappers de dimensao.
    var inOverworld = player.level.overworld === true;
    var dx = player.x - NATAL_MUSIC_X;
    var dz = player.z - NATAL_MUSIC_Z;
    var inside = inOverworld && (dx * dx + dz * dz) <= (NATAL_MUSIC_RADIUS * NATAL_MUSIC_RADIUS);
    var state = active[id];

    if (enabled && inside) {
      if (!state) {
        active[id] = { name: name, elapsedTicks: 0, volume: volume };
        natalMusicPlay(server, name, volume);
      } else {
        state.name = name;
        state.elapsedTicks += 20;
        if (state.elapsedTicks >= NATAL_TRACK_DURATION_TICKS) {
          natalMusicStop(server, name, state.volume);
          natalMusicPlay(server, name, volume);
          state.elapsedTicks = 0;
          state.volume = volume;
        }
      }
    } else if (state) {
      natalMusicStop(server, name, state.volume);
      delete active[id];
    }
  });

  // Remove estados de jogadores que desconectaram.
  Object.keys(active).forEach(function (id) {
    if (!online[id]) delete active[id];
  });
});
