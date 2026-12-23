// Natal no Spawn - Minecraft Java 1.21.1 / NeoForge + KubeJS 2101.7.x
// Comandos OP: /natalmusic volume <0-100> | status | start | stop | restart
// O som e posicional, centralizado na coordenada informada pelo administrador.

const NATAL_MUSIC_X = -264;
const NATAL_MUSIC_Y = 65;
const NATAL_MUSIC_Z = 776;
const NATAL_MUSIC_RADIUS = 96;
// /playsound volume 6 faz o servidor enviar o evento ate 16 * 6 = 96 blocos.
// O ganho real e definido individualmente no sounds.json: (volume global / 600).
const NATAL_MUSIC_COMMAND_VOLUME = 6.0;
// AJUSTE para a duracao exata do OGG depois de converte-lo (em segundos).
// Veja o comando ffprobe no LEIA-ME. 3600 e apenas um valor inicial de 60 minutos.
const NATAL_TRACK_DURATION_SECONDS = 3600;
const NATAL_TRACK_DURATION_TICKS = NATAL_TRACK_DURATION_SECONDS * 20;

// Estado temporario deste script. No KubeJS 1.21.1, 'global' e
// somente leitura em server_scripts; por isso usamos um objeto local.
// A musica ativa e reconstruida automaticamente para cada jogador.
const NATAL_MUSIC_RUNTIME = { activePlayers: {}, tickCounter: 0 };

function natalMusicEventId(volume) {
  const safeVolume = Math.max(1, Math.min(100, Math.round(volume)));
  return `natal:christmas_${String(safeVolume).padStart(3, '0')}`;
}

function natalMusicEnsureData(server) {
  const data = server.persistentData;
  if (!data.getBoolean('natal_music_initialized')) {
    data.putInt('natal_music_volume', 60);
    data.putBoolean('natal_music_enabled', true);
    data.putBoolean('natal_music_initialized', true);
  }
}

function natalMusicStop(server, playerName, volume) {
  if (volume <= 0) return;
  server.runCommandSilent(`stopsound ${playerName} record ${natalMusicEventId(volume)}`);
}

function natalMusicPlay(server, playerName, volume) {
  if (volume <= 0) return;
  server.runCommandSilent(
    `playsound ${natalMusicEventId(volume)} record ${playerName} ${NATAL_MUSIC_X} ${NATAL_MUSIC_Y} ${NATAL_MUSIC_Z} ${NATAL_MUSIC_COMMAND_VOLUME} 1 0`
  );
}

function natalMusicRestartActive(server, oldVolume, newVolume) {
  const active = NATAL_MUSIC_RUNTIME.activePlayers;
  Object.keys(active).forEach(id => {
    const state = active[id];
    natalMusicStop(server, state.name, oldVolume);
    if (newVolume > 0) natalMusicPlay(server, state.name, newVolume);
    state.elapsedTicks = 0;
    state.volume = newVolume;
  });
}

ServerEvents.basicCommand('natalmusic', event => {
  const server = event.server;
  natalMusicEnsureData(server);
  const data = server.persistentData;
  const args = String(event.input || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const action = args[0] || 'status';
  const volume = data.getInt('natal_music_volume');
  const enabled = data.getBoolean('natal_music_enabled');

  if (action === 'volume') {
    if (args.length !== 2 || !/^\d{1,3}$/.test(args[1])) {
      event.respond('Uso: /natalmusic volume <0-100>');
      return;
    }
    const nextVolume = Number(args[1]);
    if (nextVolume < 0 || nextVolume > 100) {
      event.respond('O volume precisa estar entre 0 e 100.');
      return;
    }
    data.putInt('natal_music_volume', nextVolume);
    if (enabled) natalMusicRestartActive(server, volume, nextVolume);
    event.respond(`Volume global da música natalina: ${nextVolume}%.${nextVolume === 0 ? ' Música silenciada.' : ' A faixa dos jogadores na área foi reiniciada para aplicar o novo volume.'}`);
    return;
  }

  if (action === 'status') {
    event.respond(`Música natalina: ${enabled ? 'ativada' : 'desativada'} | Volume global: ${volume}% | Emissor: ${NATAL_MUSIC_X} ${NATAL_MUSIC_Y} ${NATAL_MUSIC_Z} | Alcance: ${NATAL_MUSIC_RADIUS} blocos.`);
    return;
  }

  if (action === 'stop') {
    const active = NATAL_MUSIC_RUNTIME.activePlayers;
    Object.keys(active).forEach(id => natalMusicStop(server, active[id].name, active[id].volume || volume));
    NATAL_MUSIC_RUNTIME.activePlayers = {};
    data.putBoolean('natal_music_enabled', false);
    event.respond('Música natalina desativada para todos os jogadores.');
    return;
  }

  if (action === 'start') {
    data.putBoolean('natal_music_enabled', true);
    event.respond('Música natalina ativada. Ela começará para quem estiver dentro da área sonora.');
    return;
  }

  if (action === 'restart') {
    natalMusicRestartActive(server, volume, volume);
    event.respond('Música reiniciada para os jogadores atualmente dentro da área sonora.');
    return;
  }

  event.respond('Comandos: /natalmusic volume <0-100> | status | start | stop | restart');
});

// Verifica a posição dos jogadores uma vez por segundo.
ServerEvents.tick(event => {
  NATAL_MUSIC_RUNTIME.tickCounter++;
  if (NATAL_MUSIC_RUNTIME.tickCounter % 20 !== 0) return;

  const server = event.server;
  natalMusicEnsureData(server);
  const data = server.persistentData;
  const enabled = data.getBoolean('natal_music_enabled');
  const volume = data.getInt('natal_music_volume');
  const active = NATAL_MUSIC_RUNTIME.activePlayers;
  const online = {};

  server.players.forEach(player => {
    const id = String(player.uuid);
    const name = String(player.username);
    online[id] = true;

    // O efeito existe apenas no Overworld, para nao repetir o spawn em outras dimensoes.
    const inOverworld = player.level == server.overworld;
    const dx = player.x - NATAL_MUSIC_X;
    const dz = player.z - NATAL_MUSIC_Z;
    const inside = inOverworld && (dx * dx + dz * dz) <= (NATAL_MUSIC_RADIUS * NATAL_MUSIC_RADIUS);
    const state = active[id];

    if (enabled && inside) {
      if (!state) {
        active[id] = { name: name, elapsedTicks: 0, volume: volume };
        natalMusicPlay(server, name, volume);
      } else {
        state.name = name;
        state.elapsedTicks += 20;
        if (state.elapsedTicks >= NATAL_TRACK_DURATION_TICKS) {
          natalMusicStop(server, name, state.volume || volume);
          natalMusicPlay(server, name, volume);
          state.elapsedTicks = 0;
          state.volume = volume;
        }
      }
    } else if (state) {
      natalMusicStop(server, name, state.volume || volume);
      delete active[id];
    }
  });

  // Limpa entradas de jogadores desconectados.
  Object.keys(active).forEach(id => {
    if (!online[id]) delete active[id];
  });
});
