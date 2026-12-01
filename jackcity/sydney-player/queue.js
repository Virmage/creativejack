function startJackcityQueue(player, notify, wakeUrl) {
    let signalling = new URL(new URLSearchParams(location.search).get('ss'));
    let endpoint = new URL('/jackcity-queue', signalling.href.replace(/^wss:/, 'https:'));
    const panel = document.createElement('section');
    panel.className = 'jackcity-queue';
    panel.innerHTML = `
        <div class="jackcity-queue-card">
            <h1>JACKCITY</h1>
            <p role="status">Checking for a game slot…</p>
            <video muted loop playsinline controls preload="none" hidden></video>
            <button type="button" hidden>Enter game</button>
            <button type="button" class="queue-leave">Leave queue</button>
        </div>`;
    document.body.append(panel);
    const status = panel.querySelector('p');
    const action = panel.querySelector('button');
    const leave = panel.querySelector('.queue-leave');
    const reel = panel.querySelector('video');
    let ticket;
    let assignedStreamer;
    let connecting = false;
    let hasWaited = false;
    let playbackTimeout;
    let finished = false;
    let actionName;
    let poll;

    async function request(action, keepalive = false) {
        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ action, id: ticket }),
            cache: 'no-store',
            keepalive,
            signal: keepalive ? undefined : AbortSignal.timeout(4000),
        });
        if (!response.ok) throw new Error('Queue service unavailable');
        return response.json();
    }

    function setAction(name, label) {
        actionName = name;
        action.textContent = label ?? '';
        action.hidden = !name;
    }

    panel.hidden = true;

    function showPanel() {
        panel.hidden = false;
        notify('jackcity-queue-open');
    }

    function enterGame() {
        if (connecting) return;
        connecting = true;
        const playerUrl = new URL(location.href);
        playerUrl.searchParams.set('StreamerId', assignedStreamer);
        history.replaceState(null, '', playerUrl);
        panel.hidden = true;
        reel.pause();
        setAction();
        playbackTimeout = setTimeout(() => {
            if (ticket) request('leave', true).catch(() => {});
            showState({ state: 'ended' });
        }, 25_000);
        player.connect();
    }

    function showState(reply) {
        ticket = reply.id ?? ticket;
        assignedStreamer = reply.streamer ?? assignedStreamer;
        const waiting = reply.state === 'waiting';
        reel.hidden = !waiting;
        if (waiting && !reel.hasAttribute('src')) reel.src = './queue-preview.mp4';
        if (!waiting) reel.pause();
        leave.textContent = connecting ? 'Exit game' : 'Leave queue';
        leave.hidden = reply.state === 'check';
        if (reply.state === 'waiting') {
            hasWaited = true;
            showPanel();
            status.textContent = `You’re #${reply.position} in line`;
            setAction();
        } else if (reply.state === 'ready') {
            if (connecting) return;
            if (!hasWaited) return enterGame();
            showPanel();
            status.textContent = 'Your game is ready';
            setAction('enter', 'Enter game');
        } else if (reply.state === 'check') {
            if (document.pointerLockElement) document.exitPointerLock();
            panel.hidden = false;
            panel.classList.add('presence');
            status.textContent = `Still playing? ${reply.seconds}s to keep your slot.`;
            setAction('continue', 'I’m still here');
        } else if (reply.state === 'playing') {
            if (panel.classList.contains('presence')) {
                panel.classList.remove('presence');
                panel.hidden = true;
            }
        } else {
            if (finished) return;
            finished = true;
            clearTimeout(playbackTimeout);
            player.disconnect();
            showPanel();
            panel.classList.remove('presence');
            status.textContent = connecting ? 'Your game session has ended.' :
                reply.state === 'offline' ? 'Play is currently offline.' :
                reply.state === 'full' ? 'The queue is full.' : 'Your turn expired.';
            setAction('retry', 'Try again');
        }
    }

    async function refresh(command) {
        clearTimeout(poll);
        try {
            showState(await request(command));
        } catch {
            if (!connecting) {
                showPanel();
                status.textContent = 'Play is currently offline.';
                setAction('retry', 'Try again');
                finished = true;
            }
        }
        if (!finished) poll = setTimeout(() => refresh('status'), 1000);
    }

    function exit() {
        if (ticket) request('leave', true).catch(() => {});
        if (parent === window) location.assign('./?exited=1');
        else notify('jackcity-exit-game');
    }

    player.setSignallingUrlBuilder(() => {
        signalling.searchParams.set('queue', ticket);
        return signalling.href;
    });
    document.addEventListener('playing', event => {
        if (event.target === reel) return;
        clearTimeout(playbackTimeout);
        panel.hidden = true;
    }, true);
    player.addEventListener('webRtcDisconnected', () => {
        if (!finished && connecting) {
            if (ticket) request('leave', true).catch(() => {});
            showState({ state: 'ended' });
        }
    });
    action.addEventListener('click', () => {
        if (actionName === 'continue') refresh('continue');
        else if (actionName === 'retry') location.reload();
        else if (actionName === 'enter') enterGame();
    });
    leave.addEventListener('click', exit);
    window.addEventListener('pagehide', () => {
        if (ticket) navigator.sendBeacon(endpoint, JSON.stringify({ action: 'leave', id: ticket }));
    }, { once: true });
    async function wakeGame() {
        const portrait = document.createElement('section');
        portrait.className = 'jackcity-startup-portrait';
        portrait.innerHTML = `
            <div class="startup-heading">
                <h1>Choose Player</h1>
                <p role="status">Starting JACKCITY…</p>
            </div>
            <div class="startup-stats">
                <h2>Jack Emery</h2>
                <p>Creative Director</p>
                <dl>
                    <div><dt>TikTok views</dt><dd>36B+</dd></div>
                    <div><dt>Earned media</dt><dd>500M+</dd></div>
                    <div><dt>GIF views</dt><dd>200M+</dd></div>
                </dl>
            </div>`;
        document.body.append(portrait);
        let method = 'POST';
        try {
            const timeoutAt = Date.now() + 240_000;
            while (Date.now() < timeoutAt) {
                try {
                    const response = await fetch(wakeUrl, {
                        method,
                        cache: 'no-store',
                        signal: AbortSignal.timeout(12_000),
                    });
                    if (response.ok) {
                        const result = await response.json();
                        if (result.state === 'ready' &&
                            /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(result.endpoint)) {
                            endpoint = new URL('/jackcity-queue', result.endpoint);
                            signalling = new URL(result.endpoint);
                            signalling.protocol = 'wss:';
                            panel.hidden = true;
                            refresh('join');
                            return;
                        }
                        method = result.state === 'offline' ? 'POST' : 'GET';
                    }
                } catch {
                    // A cold start or a temporary request failure can be retried.
                }
                await new Promise(resolve => setTimeout(resolve, 5000));
            }
            status.textContent = 'The Sydney server took too long to start.';
            setAction('retry', 'Try again');
            showPanel();
        } finally {
            portrait.remove();
        }
    }

    if (wakeUrl) wakeGame();
    else refresh('join');
}
