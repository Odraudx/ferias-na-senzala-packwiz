// FDS: local resource packs, temporarily loaded by Minecraft's server pack loader.
// Minecraft 1.21.1 / NeoForge / KubeJS 2101.7.2.
(function () {
    const UUID = Java.loadClass('java.util.UUID');
    const PackSource = Java.loadClass('net.minecraft.server.packs.repository.PackSource');
    // Load base before extensions. Confirm final effective priority in the pilot.
    const files = [
        'FreshAnimations_v1.11.2_1.20.zip',
        'FA-All_Extensions-v1.10.3.zip',
        '-1.21.2 Fresh Moves v3.1 (With Animated Eyes).zip',
        'EnderEyes_26.3_v3.1.zip',
        'LowOnFire 1.21.3.zip',
        'Neo Vitae - Bloodborn.zip',
        'Soft-Weather-1.0-Universal.zip'
    ];
    NetworkEvents.dataReceived('fds:local_packs_load', event => {
        if (Client.isLocalServer() || !Client.player) return;
        const token = String(event.data.getString('token'));
        const connection = Client.getConnection();
        if (!connection || !token) return;
        function reply(ok, reason) {
            const current = Client.getConnection();
            if (!current || !current.equals(connection) || !Client.player) return;
            console.info('[FDS-PACKS] ' + reason);
            Client.player.sendData('fds:local_packs_result', {token: token, ok: ok, reason: String(reason)});
        }
        try {
            const dir = Client.getResourcePackDirectory();
            const paths = [];
            for (let i = 0; i < files.length; i++) {
                const path = dir.resolve(files[i]);
                if (!path.toFile().isFile()) {
                    reply(false, 'Missing local pack: ' + files[i]);
                    return;
                }
                paths.push(path);
            }
            const source = Client.getDownloadedPackSource();
            source.allowServerPacks();
            // Stable IDs are scoped to this server's local pack profile.
            const ids = [];
            for (let i = 0; i < paths.length; i++) {
                ids.push(UUID.fromString('fdf50000-2026-4000-8000-00000000000' + (i + 1)));
            }
            const completion = source.waitForPackFeedback(ids[ids.length - 1]);
            completion.whenComplete((unused, error) => {
                if (error != null) {
                    reply(false, 'Resource reload failed: ' + String(error));
                    return;
                }
                try {
                    const it = Client.getResourceManager().listPacks().iterator();
                    const loaded = [];
                    while (it.hasNext()) {
                        const pack = it.next();
                        if (pack.location().source().equals(PackSource.SERVER)) {
                            loaded.push(String(pack.packId()));
                        }
                    }
                    if (loaded.length !== files.length) {
                        reply(false, 'Expected ' + files.length + ' server packs, found ' + loaded.length + ': ' + loaded.join(', '));
                        return;
                    }
                    reply(true, 'Loaded ' + loaded.length + ' temporary packs: ' + loaded.join(', '));
                } catch (e) {
                    reply(false, 'Unable to verify loaded packs: ' + String(e));
                }
            });
            for (let i = 0; i < paths.length; i++) {
                source.pushLocalPack(ids[i], paths[i]);
                console.info('[FDS-PACKS] Requested: ' + files[i]);
            }
            // The vanilla server-pack loader clears temporary packs on disconnect.
        } catch (e) {
            reply(false, 'Unable to load local packs: ' + String(e));
        }
    });
})();
