// Natal Spawn - registro dos eventos sonoros personalizados
// Minecraft Java 1.21.1 / NeoForge / KubeJS 2101.7.2-build.381
//
// IMPORTANTE:
// Os eventos precisam existir no registro do Minecraft, alem de estarem definidos
// em kubejs/assets/natal/sounds.json. Startup scripts exigem reinicio completo.

StartupEvents.registry('sound_event', function (event) {
  for (var i = 1; i <= 100; i++) {
    var suffix = i < 10 ? '00' + i : (i < 100 ? '0' + i : '' + i);
    event.create('natal:christmas_' + suffix);
  }
});
