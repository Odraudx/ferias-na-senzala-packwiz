// Natal Spawn - Minecraft 1.21.1 / NeoForge / KubeJS 2101.7.2
// Rev. 10 - Acoustic Lib 0.4.0 | First-movement start + replay-on-volume-change
// Global soundtrack clock begins on the first server tick, even with zero players.
// Only players inside the Overworld plaza rectangle receive audio.
// Source: -264, 65, 776 | Zone X [-275, -248], Z [756, 800].
// Default volume: 2% (0.02). Leaving the zone fades out over 3.5 seconds.
// First PLAY is sent only after the player moves inside the plaza; volume changes resend PLAY.
// Server-side state confirms packet dispatch only, not that the client rendered audible sound.

var NATAL_MUSIC_API_READY = false;
var AcousticApi = null;
var ResourceLocation = null;
var Collections = null;
var SoundSource = null;
var JavaLong = null;
var NATAL_MUSIC_SOUND = null;

try {
  AcousticApi = Java.loadClass('org.bmp.acoustic.AcousticApi');
  ResourceLocation = Java.loadClass('net.minecraft.resources.ResourceLocation');
  Collections = Java.loadClass('java.util.Collections');
  SoundSource = Java.loadClass('net.minecraft.sounds.SoundSource');
  JavaLong = Java.loadClass('java.lang.Long');
  NATAL_MUSIC_SOUND = ResourceLocation.fromNamespaceAndPath('natal', 'christmas_classics');
  NATAL_MUSIC_API_READY = true;
  console.info('[NatalMusic] Acoustic Lib API carregada. Som natal: ' + NATAL_MUSIC_SOUND);
} catch (error) {
  console.error('[NatalMusic] Acoustic Lib 0.4.0 nao foi encontrada. Instale Acoustic Lib 0.4.0 e Kotlin for Forge 5.9+ no servidor e nos clientes. Erro: ' + error);
}

var NATAL_MUSIC_ZONE = {
  minX: -275,
  maxX: -248,
  minZ: 756,
  maxZ: 800
};

var NATAL_MUSIC_SOURCE = {
  x: -264.0,
  y: 65.0,
  z: 776.0,
  // The rectangular listener gate below is the actual boundary.
  // This range only controls attenuation inside that rectangle.
  range: 48.0
};

var NATAL_MUSIC_TRACK_SECONDS = 3106.899592;
var NATAL_MUSIC_TRACK_TICKS = 62138;
var NATAL_MUSIC_DEFAULT_PERCENT = 2;
var NATAL_MUSIC_CONFIG_VERSION = 3;
var NATAL_MUSIC_CHECK_TICKS = 1;
// A minimum movement delta avoids treating coordinate jitter as the first movement.
var NATAL_MUSIC_MOVEMENT_THRESHOLD_SQUARED = 0.0025;
var NATAL_MUSIC_FADE_IN_SECONDS = 1.25;
var NATAL_MUSIC_FADE_OUT_SECONDS = 3.5;
var NATAL_MUSIC_VOLUME_TRANSITION_SECONDS = 0.8;

var NATAL_MUSIC_RUNTIME = {
  serverStartGameTime: null,
  tickCounter: 0,
  generation: 0,
  activePlayers: {},
  movementBaseline: {},
  lastPositions: {},
  apiWarningPrinted: false,
  clockErrorReported: false
};

function natalMusicEnsureData(server) {
  var data = server.persistentData;

  if (!data.getBoolean('natal_music_initialized')) {
    data.putInt('natal_music_volume', NATAL_MUSIC_DEFAULT_PERCENT);
    data.putBoolean('natal_music_enabled', true);
    data.putBoolean('natal_music_initialized', true);
  }

  // One-time migration: enforce the requested 2% default for existing installs.
  // Later OP changes remain persistent across server restarts.
  if (data.getInt('natal_music_config_version') < NATAL_MUSIC_CONFIG_VERSION) {
    data.putInt('natal_music_volume', NATAL_MUSIC_DEFAULT_PERCENT);
    data.putInt('natal_music_config_version', NATAL_MUSIC_CONFIG_VERSION);
  }
}

function natalMusicPlayerId(player) {
  return String(player.uuid);
}

function natalMusicPlayerName(player) {
  return String(player.username);
}

function natalMusicPlayerCollection(player) {
  return Collections.singletonList(player);
}

// Rhino cannot infer whether Collections.singletonList matches the Acoustic
// ServerPlayer... overload or the Collection overload. Select the exact
// Collection signatures explicitly, as supported by KubeJS Java interop.
function natalMusicApiPlay(sound, player) {
  return AcousticApi['play(net.minecraft.resources.ResourceLocation,java.util.Collection)'](
    sound,
    natalMusicPlayerCollection(player)
  );
}

function natalMusicApiStop(instanceId, player) {
  return AcousticApi['stop(java.lang.String,java.util.Collection)'](
    instanceId,
    natalMusicPlayerCollection(player)
  );
}

function natalMusicApiUpdate(instanceId, player) {
  return AcousticApi['update(java.lang.String,java.util.Collection)'](
    instanceId,
    natalMusicPlayerCollection(player)
  );
}

function natalMusicWorldTime(server) {
  // ServerLevel itself does not expose getGameTime() to Rhino.
  // KubeJS exposes Level#getLevelData() as `levelData`, and LevelData#getGameTime()
  // as `gameTime` on that object (KubeJS 1.21.1 type reference).
  var level = server.overworld();
  var value = level.levelData.gameTime;
  var numeric = Number(value);

  if (value === null || value === undefined || !isFinite(numeric)) {
    throw new Error('A propriedade ServerLevel.levelData.gameTime nao retornou um game time valido: ' + value);
  }

  return numeric;
}

// This clock is established by ServerEvents.tick, not by player login.
// Server ticks continue while the dedicated server has zero online players.
function natalMusicGetPhase(server) {
  var now = natalMusicWorldTime(server);
  if (NATAL_MUSIC_RUNTIME.serverStartGameTime === null) {
    NATAL_MUSIC_RUNTIME.serverStartGameTime = now;
    console.info('[NatalMusic] Relogio global da playlist iniciado no boot do servidor: gameTime=' + now);
  }

  var elapsedTicks = Math.max(0, now - NATAL_MUSIC_RUNTIME.serverStartGameTime);
  var phaseTicks = elapsedTicks % NATAL_MUSIC_TRACK_TICKS;

  return {
    now: now,
    elapsedTicks: elapsedTicks,
    phaseTicks: phaseTicks,
    offsetSeconds: phaseTicks / 20.0,
    ticksToNextLoop: NATAL_MUSIC_TRACK_TICKS - phaseTicks
  };
}

function natalMusicIsInsideZone(player) {
  if (String(player.level.dimension) !== 'minecraft:overworld') return false;

  var x = Number(player.x);
  var z = Number(player.z);
  return x >= NATAL_MUSIC_ZONE.minX && x <= NATAL_MUSIC_ZONE.maxX &&
    z >= NATAL_MUSIC_ZONE.minZ && z <= NATAL_MUSIC_ZONE.maxZ;
}

function natalMusicMakeBuilder(player, instanceId, volumePercent) {
  return natalMusicApiPlay(NATAL_MUSIC_SOUND, player)
    .withId(instanceId)
    .volume(Math.max(0, Math.min(100, Number(volumePercent))) / 100.0)
    .category(SoundSource.RECORDS)
    .at(NATAL_MUSIC_SOURCE.x, NATAL_MUSIC_SOURCE.y, NATAL_MUSIC_SOURCE.z)
    .range(NATAL_MUSIC_SOURCE.range)
    .exclusive(true);
}

function natalMusicStartForPlayer(server, player, volumePercent) {
  if (!NATAL_MUSIC_API_READY) {
    if (!NATAL_MUSIC_RUNTIME.apiWarningPrinted) {
      console.error('[NatalMusic] Reproducao indisponivel: Acoustic Lib 0.4.0 nao esta carregada.');
      NATAL_MUSIC_RUNTIME.apiWarningPrinted = true;
    }
    return null;
  }

  var phase = natalMusicGetPhase(server);
  var playerPart = natalMusicPlayerId(player).replace(/-/g, '');
  NATAL_MUSIC_RUNTIME.generation++;
  var generation = String(NATAL_MUSIC_RUNTIME.generation);
  var baseId = 'natal_plaza_' + playerPart + '_' + generation;
  var tailId = baseId + '_tail';
  var loopId = baseId + '_loop';
  var ids = [];

  try {
    if (phase.phaseTicks === 0) {
      // The global track is exactly at its beginning: start infinite playback now.
      natalMusicMakeBuilder(player, loopId, volumePercent)
        .start(0.0)
        .loop()
        .fadeIn(NATAL_MUSIC_FADE_IN_SECONDS, false)
        .execute();
      ids.push(loopId);
    } else {
      // Late listener: play the remaining tail of the current global cycle once.
      natalMusicMakeBuilder(player, tailId, volumePercent)
        .start(phase.offsetSeconds)
        .end(NATAL_MUSIC_TRACK_SECONDS)
        .once()
        .fadeIn(NATAL_MUSIC_FADE_IN_SECONDS, false)
        .execute();
      ids.push(tailId);

      // At the next global boundary, switch to the full track and loop it forever.
      // Acoustic 0.4.0 schedules this against the client's synchronized level gameTime.
      var nextLoopGameTime = phase.now + phase.ticksToNextLoop;
      natalMusicMakeBuilder(player, loopId, volumePercent)
        .start(0.0)
        .startAt(JavaLong.valueOf(String(nextLoopGameTime)))
        .loop()
        .execute();
      ids.push(loopId);
    }

    console.info('[NatalMusic] Ouvinte conectado a playlist global: ' + natalMusicPlayerName(player) +
      ' | ganho=' + volumePercent + '%' +
      ' | faixa=' + phase.offsetSeconds.toFixed(2) + 's' +
      ' | proximo loop em=' + (phase.ticksToNextLoop / 20.0).toFixed(2) + 's' +
      ' | retangulo X=' + NATAL_MUSIC_ZONE.minX + '..' + NATAL_MUSIC_ZONE.maxX +
      ' Z=' + NATAL_MUSIC_ZONE.minZ + '..' + NATAL_MUSIC_ZONE.maxZ);

    return {
      name: natalMusicPlayerName(player),
      ids: ids,
      volume: Number(volumePercent)
    };
  } catch (error) {
    console.error('[NatalMusic] Falha ao iniciar a faixa para ' + natalMusicPlayerName(player) + ': ' + error);
    return null;
  }
}

function natalMusicStopState(player, state, fadeSeconds) {
  if (!NATAL_MUSIC_API_READY || !state || !state.ids) return;

  try {
    state.ids.forEach(function (instanceId) {
      natalMusicApiStop(instanceId, player)
        .fadeOut(fadeSeconds)
        .execute();
    });
  } catch (error) {
    console.error('[NatalMusic] Falha ao aplicar fade-out para ' + natalMusicPlayerName(player) + ': ' + error);
  }
}

function natalMusicFindOnlinePlayer(server, expectedId) {
  var found = null;
  server.players.forEach(function (player) {
    if (natalMusicPlayerId(player) === expectedId) found = player;
  });
  return found;
}

function natalMusicPlayerPosition(player) {
  return {
    x: Number(player.x),
    y: Number(player.y),
    z: Number(player.z)
  };
}

function natalMusicMovedSince(previous, current) {
  if (!previous) return false;
  var dx = current.x - previous.x;
  var dy = current.y - previous.y;
  var dz = current.z - previous.z;
  return (dx * dx + dy * dy + dz * dz) >= NATAL_MUSIC_MOVEMENT_THRESHOLD_SQUARED;
}

// A fresh PLAY packet is intentional here. Acoustic 0.4.0 UPDATE only changes an
// already-created client instance; it cannot recover a PLAY packet discarded
// before the client level existed. Stop old IDs first to avoid exclusive-sound
// arbitration rejecting the replacement at the same priority.
function natalMusicRestartForPlayer(server, player, volumePercent, reason) {
  var id = natalMusicPlayerId(player);
  var previous = NATAL_MUSIC_RUNTIME.activePlayers[id];

  if (previous) {
    natalMusicStopState(player, previous, 0.0);
    delete NATAL_MUSIC_RUNTIME.activePlayers[id];
  }

  var restarted = natalMusicStartForPlayer(server, player, volumePercent);
  if (!restarted) return false;

  NATAL_MUSIC_RUNTIME.activePlayers[id] = restarted;
  console.info('[NatalMusic] Reenvio de reproducao para ' + natalMusicPlayerName(player) +
    ' | motivo=' + reason + ' | fase global preservada');
  return true;
}

function natalMusicStopAll(server, fadeSeconds) {
  Object.keys(NATAL_MUSIC_RUNTIME.activePlayers).forEach(function (id) {
    var player = natalMusicFindOnlinePlayer(server, id);
    if (player) {
      natalMusicStopState(player, NATAL_MUSIC_RUNTIME.activePlayers[id], fadeSeconds);
    }
  });
  NATAL_MUSIC_RUNTIME.activePlayers = {};
  NATAL_MUSIC_RUNTIME.movementBaseline = {};
}

function natalMusicGetPositionInfo(player) {
  return {
    dimension: String(player.level.dimension),
    x: Number(player.x),
    y: Number(player.y),
    z: Number(player.z),
    inside: natalMusicIsInsideZone(player)
  };
}

// The clock advances on every server tick, even if server.players is empty.
// The rectangle decides only which online clients receive the ambient audio.
ServerEvents.tick(function (event) {
  var server = event.server;
  natalMusicEnsureData(server);

  // Keep the service alive even when nobody is online. If the world-time API
  // ever fails, report once and skip this tick instead of spamming stack traces.
  try {
    natalMusicGetPhase(server);
  } catch (clockError) {
    if (!NATAL_MUSIC_RUNTIME.clockErrorReported) {
      console.error('[NatalMusic] Nao foi possivel ler o relogio global do Overworld. Verifique ServerLevel.levelData.gameTime. Erro: ' + clockError);
      NATAL_MUSIC_RUNTIME.clockErrorReported = true;
    }
    return;
  }
  NATAL_MUSIC_RUNTIME.clockErrorReported = false;

  NATAL_MUSIC_RUNTIME.tickCounter++;
  if (NATAL_MUSIC_RUNTIME.tickCounter % NATAL_MUSIC_CHECK_TICKS !== 0) return;

  var data = server.persistentData;
  var enabled = data.getBoolean('natal_music_enabled');
  var volume = data.getInt('natal_music_volume');
  var online = {};

  server.players.forEach(function (player) {
    var id = natalMusicPlayerId(player);
    online[id] = true;

    var inside = natalMusicIsInsideZone(player);
    var state = NATAL_MUSIC_RUNTIME.activePlayers[id];
    var currentPosition = natalMusicPlayerPosition(player);
    var previousServerPosition = NATAL_MUSIC_RUNTIME.lastPositions[id];
    var movedSinceLastTick = natalMusicMovedSince(previousServerPosition, currentPosition);
    NATAL_MUSIC_RUNTIME.lastPositions[id] = currentPosition;

    if (enabled && inside) {
      if (!state) {
        var previousInsidePosition = NATAL_MUSIC_RUNTIME.movementBaseline[id];
        var moved = previousInsidePosition
          ? natalMusicMovedSince(previousInsidePosition, currentPosition)
          : movedSinceLastTick;

        // Sample every server tick. If the player crossed into the plaza while moving,
        // that movement also qualifies; if they logged in already inside, the first
        // movement after the initial position snapshot qualifies.
        NATAL_MUSIC_RUNTIME.movementBaseline[id] = currentPosition;
        if (!previousInsidePosition) {
          console.info('[NatalMusic] Jogador detectado na praca; aguardando primeiro movimento: ' + natalMusicPlayerName(player));
        }

        if (moved) {
          console.info('[NatalMusic] Primeiro movimento detectado na praca: ' + natalMusicPlayerName(player));
          var started = natalMusicStartForPlayer(server, player, volume);
          if (started) {
            NATAL_MUSIC_RUNTIME.activePlayers[id] = started;
            delete NATAL_MUSIC_RUNTIME.movementBaseline[id];
          }
        }
      } else {
        if (state.volume !== volume) {
          // Volume changes deliberately resend PLAY at the current global phase.
          // This also recovers a client instance that never accepted the first packet.
          natalMusicRestartForPlayer(server, player, volume, 'alteracao de volume');
        }
      }
    } else {
      delete NATAL_MUSIC_RUNTIME.movementBaseline[id];
      if (state) {
        natalMusicStopState(player, state, NATAL_MUSIC_FADE_OUT_SECONDS);
        delete NATAL_MUSIC_RUNTIME.activePlayers[id];
        console.info('[NatalMusic] Ouvinte saiu da praca: ' + natalMusicPlayerName(player) +
          ' | fade-out=' + NATAL_MUSIC_FADE_OUT_SECONDS + 's');
      }
    }
  });

  Object.keys(NATAL_MUSIC_RUNTIME.activePlayers).forEach(function (id) {
    if (!online[id]) delete NATAL_MUSIC_RUNTIME.activePlayers[id];
  });
  Object.keys(NATAL_MUSIC_RUNTIME.movementBaseline).forEach(function (id) {
    if (!online[id]) delete NATAL_MUSIC_RUNTIME.movementBaseline[id];
  });
  Object.keys(NATAL_MUSIC_RUNTIME.lastPositions).forEach(function (id) {
    if (!online[id]) delete NATAL_MUSIC_RUNTIME.lastPositions[id];
  });
});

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

    data.putInt('natal_music_volume', requestedVolume);
    var restarted = 0;
    Object.keys(NATAL_MUSIC_RUNTIME.activePlayers).forEach(function (id) {
      var player = natalMusicFindOnlinePlayer(server, id);
      if (player && natalMusicRestartForPlayer(server, player, requestedVolume, 'comando de volume')) {
        restarted++;
      }
    });
    event.respond('Volume global: ' + requestedVolume + '%. Reproducao reenviada no ponto atual da playlist (' + restarted + ' ouvinte(s)).');
    return;
  }

  if (action === 'status') {
    var phase = natalMusicGetPhase(server);
    event.respond(
      'Musica da praca: ' + (enabled ? 'ativada' : 'desativada') +
      ' | Volume: ' + currentVolume + '%' +
      ' | Relogio global: ativo desde o boot' +
      ' | Posicao: ' + phase.offsetSeconds.toFixed(1) + 's / ' + NATAL_MUSIC_TRACK_SECONDS + 's' +
      ' | Zona X=' + NATAL_MUSIC_ZONE.minX + '..' + NATAL_MUSIC_ZONE.maxX +
      ', Z=' + NATAL_MUSIC_ZONE.minZ + '..' + NATAL_MUSIC_ZONE.maxZ +
      ' | Fonte=' + NATAL_MUSIC_SOURCE.x + ' ' + NATAL_MUSIC_SOURCE.y + ' ' + NATAL_MUSIC_SOURCE.z +
      ' | Alcance acustico=' + NATAL_MUSIC_SOURCE.range + ' blocos' +
      ' | Pacotes PLAY enviados=' + Object.keys(NATAL_MUSIC_RUNTIME.activePlayers).length +
      ' | Aguardando primeiro movimento=' + Object.keys(NATAL_MUSIC_RUNTIME.movementBaseline).length +
      ' | Acoustic API=' + (NATAL_MUSIC_API_READY ? 'OK' : 'AUSENTE')
    );
    return;
  }

  if (action === 'debug') {
    var reports = [];
    server.players.forEach(function (player) {
      var info = natalMusicGetPositionInfo(player);
      var id = natalMusicPlayerId(player);
      reports.push(
        natalMusicPlayerName(player) + ': dim=' + info.dimension +
        ', pos=' + info.x.toFixed(1) + ' ' + info.y.toFixed(1) + ' ' + info.z.toFixed(1) +
        ', dentro_da_praca=' + info.inside +
        ', pacote_play_enviado=' + Boolean(NATAL_MUSIC_RUNTIME.activePlayers[id]) +
        ', aguardando_primeiro_movimento=' + Boolean(NATAL_MUSIC_RUNTIME.movementBaseline[id])
      );
    });
    event.respond(reports.length ? 'NatalMusic DEBUG | ' + reports.join(' || ') : 'Nenhum jogador online. O relogio global continua avancando desde o boot.');
    return;
  }

  if (action === 'stop') {
    natalMusicStopAll(server, NATAL_MUSIC_FADE_OUT_SECONDS);
    data.putBoolean('natal_music_enabled', false);
    event.respond('Musica da praca desativada. O relogio global continua avancando.');
    return;
  }

  if (action === 'start') {
    data.putBoolean('natal_music_enabled', true);
    event.respond('Musica da praca ativada. Jogadores dentro do retangulo receberao a posicao atual da playlist.');
    return;
  }

  if (action === 'restart') {
    natalMusicStopAll(server, 0.0);
    NATAL_MUSIC_RUNTIME.serverStartGameTime = natalMusicWorldTime(server);
    var restartedListeners = 0;
    if (data.getBoolean('natal_music_enabled')) {
      server.players.forEach(function (player) {
        if (!natalMusicIsInsideZone(player)) return;
        var started = natalMusicStartForPlayer(server, player, data.getInt('natal_music_volume'));
        if (started) {
          NATAL_MUSIC_RUNTIME.activePlayers[natalMusicPlayerId(player)] = started;
          restartedListeners++;
        }
      });
    }
    event.respond('Relogio global reiniciado do inicio. Reproducao reenviada para ' + restartedListeners + ' ouvinte(s) dentro da praca.');
    return;
  }

  event.respond('Comandos: /natalmusic volume <0-100> | status | start | stop | restart | debug');
});
