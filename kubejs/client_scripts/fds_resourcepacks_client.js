// FDS local resource packs - client revision 1.2
// MC 1.21.1 / NeoForge / KubeJS 2101.7.2
// Only acts after receiving the FDS server handshake. No options.txt edits.
(function () {
    var FILES = [
        'FreshAnimations_v1.11.2_1.20.zip',
        'FA-All_Extensions-v1.10.3.zip',
        '-1.21.2 Fresh Moves v3.1 (With Animated Eyes).zip',
        'EnderEyes_26.3_v3.1.zip',
        'LowOnFire 1.21.3.zip',
        'Neo Vitae - Bloodborn.zip',
        'Soft-Weather-1.0-Universal.zip'
    ];
    // Rhino exposes some Java getters as properties, others as methods.
    function member(obj, method, property) {
        if (obj == null) throw new Error('Missing receiver: ' + method);
        if (typeof obj[method] === 'function') return obj[method]();
        if (property && typeof obj[property] === 'function') return obj[property]();
        if (property && obj[property] !== undefined) return obj[property];
        if (obj[method] !== undefined) return obj[method];
        throw new Error('Unavailable member: ' + method);
    }
    function connectionNow() { return member(Client, 'getConnection', 'connection'); }
    function sameConnection(connection) {
        var current = connectionNow();
        return current != null && (current === connection || current.equals(connection));
    }
    function serverPackCount(packSource) {
        var resources = member(Client, 'getResourceManager', 'resourceManager');
        var stream = member(resources, 'listPacks', 'packs');
        var iterator = stream.iterator();
        var count = 0;
        try {
            while (iterator.hasNext()) {
                var pack = iterator.next();
                var location = member(pack, 'location', 'location');
                var source = member(location, 'source', 'source');
                if (source != null && source.equals(packSource.SERVER)) count++;
            }
        } finally {
            if (typeof stream.close === 'function') stream.close();
        }
        return count;
    }
    NetworkEvents.dataReceived('fds:local_packs_load', function (event) {
        var connection = null;
        var token = '';
        var finished = false;
        var loader = null;
        var pushed = [];
        function reply(ok, reason) {
            if (finished) return;
            finished = true;
            var message = String(reason).slice(0, 480);
            console.info('[FDS-PACKS] ' + (ok ? 'OK: ' : 'FAIL: ') + message);
            try {
                if (connection != null && token && sameConnection(connection) && Client.player != null) {
                    Client.player.sendData('fds:local_packs_result', {token: token, ok: ok, reason: message});
                }
            } catch (error) { console.error('[FDS-PACKS] Reply failed: ' + error); }
        }
        function fail(reason) {
            // Remove only packs pushed by this request, never unrelated server packs.
            try {
                if (loader != null && connection != null && sameConnection(connection)) {
                    for (var j = pushed.length - 1; j >= 0; j--) loader.popPack(pushed[j]);
                }
            } catch (error) { console.warn('[FDS-PACKS] Cleanup: ' + error); }
            reply(false, reason);
        }
        try {
            if (member(Client, 'isLocalServer', 'localServer') || Client.player == null) return;
            token = String(event.data.getString('token'));
            connection = connectionNow();
            if (!token || connection == null) return;
            // Resolve only fixed names, never a path supplied by the server.
            var UUID = Java.loadClass('java.util.UUID');
            var PackSource = Java.loadClass('net.minecraft.server.packs.repository.PackSource');
            var repository = member(Client, 'getResourcePackRepository', 'resourcePackRepository');
            var directory = member(Client, 'getResourcePackDirectory', 'resourcePackDirectory');
            // Refresh discovery without changing the player's selected packs.
            repository.reload();
            var paths = [];
            var ids = [];
            for (var i = 0; i < FILES.length; i++) {
                if (repository.getPack('file/' + FILES[i]) == null) {
                    reply(false, 'Pack not discovered in resourcepacks: ' + FILES[i]);
                    return;
                }
                paths.push(directory.resolve(FILES[i]));
                ids.push(UUID.fromString('fdf50000-2026-4000-8000-00000000000' + (i + 1)));
            }
            loader = member(Client, 'getDownloadedPackSource', 'downloadedPackSource');
            var before = serverPackCount(PackSource);
            loader.allowServerPacks();
            // Register feedback before enqueueing the batch; do not launch seven reloads.
            var completion = loader.waitForPackFeedback(ids[ids.length - 1]);
            completion.whenComplete(function (unused, error) {
                try {
                    if (!sameConnection(connection) || finished) return;
                    if (error != null) { fail('Resource reload failed: ' + error); return; }
                    var after = serverPackCount(PackSource);
                    if (after - before !== FILES.length) {
                        fail('Expected ' + FILES.length + ' new temporary packs; found ' + (after - before));
                        return;
                    }
                    reply(true, 'Loaded ' + FILES.length + ' temporary resource packs');
                } catch (err) { fail('Unable to verify packs: ' + err); }
            });
            for (var k = 0; k < paths.length && !finished; k++) {
                pushed.push(ids[k]);
                loader.pushLocalPack(ids[k], paths[k]);
                console.info('[FDS-PACKS] Requested: ' + FILES[k]);
            }
        } catch (error) { fail('Unable to load local packs: ' + error); }
    });
})();
