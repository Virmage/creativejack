function startJackcityQueue(player, notify, wakeUrl, coverPath, mobile, overflowWakeUrl) {
    let signalling = new URL(new URLSearchParams(location.search).get('ss'));
    let endpoint = new URL('/jackcity-queue', signalling.href.replace(/^wss:/, 'https:'));
    const panel = document.createElement('section');
    panel.className = 'jackcity-queue';
    panel.innerHTML = `
        <div class="jackcity-queue-card">
            <h1>JACK<span>CITY</span></h1>
            <p role="status">Checking for a game slot…</p>
            <div class="queue-trailer" hidden>
                <video aria-label="JACKCITY trailer" muted loop playsinline preload="none" poster="/jackcity-assets/cover.webp"></video>
                <button type="button" class="queue-trailer-play" hidden>Play trailer</button>
            </div>
            <div class="queue-actions">
                <button type="button" class="queue-action" hidden>Enter game</button>
                <button type="button" class="queue-leave">Leave queue</button>
            </div>
        </div>`;
    const status = panel.querySelector('[role="status"]');
    const action = panel.querySelector('.queue-action');
    const leave = panel.querySelector('.queue-leave');
    const trailer = panel.querySelector('.queue-trailer');
    const reel = trailer.querySelector('video');
    const playTrailer = trailer.querySelector('button');
    reel.muted = true;
    reel.playsInline = true;
    panel.hidden = true;
    document.body.append(panel);
    function startTrailer() {
        reel.play().then(() => { playTrailer.hidden = true; }, () => { playTrailer.hidden = false; });
    }
    playTrailer.addEventListener('click', startTrailer);
    let ticket;
    let assignedStreamer;
    let connecting = false;
    let hasWaited = false;
    let playbackTimeout;
    let playbackHint;
    let firstFrame = false;
    let manualPlayback = false;
    let portrait;
    let finished = false;
    let actionName;
    let poll;
    let nextOverflowCheck = 0;
    let overflowStarting = false;
    let usingOverflow = false;

    async function request(action, keepalive = false, url = endpoint, ticketId = ticket) {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ action, id: ticketId }),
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

    function showPanel() {
        portrait?.remove();
        portrait = null;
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
        trailer.hidden = true;
        reel.pause();
        setAction();
        showPortrait('Connecting game video…');
        notify('jackcity-stream-connecting');
        playbackHint = setTimeout(() => {
            if (firstFrame || finished || !mobile) return;
            const video = document.getElementById('streamingVideo');
            if (video?.srcObject && video.paused) showResumeVideo();
        }, 5000);
        waitForVideo(30_000);
        player.connect();
    }

    function waitForVideo(ms) {
        clearTimeout(playbackTimeout);
        playbackTimeout = setTimeout(() => {
            if (ticket) request('leave', true).catch(() => {});
            showState({ state: 'no-video' });
        }, ms);
    }

    function showState(reply) {
        if (finished) return;
        ticket = reply.id ?? ticket;
        assignedStreamer = reply.streamer ?? assignedStreamer;
        const waiting = reply.state === 'waiting';
        const wasWaiting = !trailer.hidden;
        trailer.hidden = !waiting;
        if (waiting && !wasWaiting) {
            if (!reel.hasAttribute('src')) reel.src = './queue-preview.mp4?v=linkedin';
            startTrailer();
        }
        if (!waiting) reel.pause();
        leave.textContent = connecting ? 'Exit game' : 'Leave queue';
        leave.hidden = reply.state === 'check';
        if (reply.state === 'waiting') {
            hasWaited = true;
            showPanel();
            status.textContent = `You’re #${reply.position} in line`;
            if (reply.position === 1 && overflowStarting) status.textContent += ' · Starting a second game…';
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
            clearTimeout(playbackHint);
            player.disconnect();
            showPanel();
            panel.classList.remove('presence');
            status.textContent = reply.state === 'no-video' ?
                (mobile ? 'The game video didn’t start. Retry, or try another network.' : 'The game video didn’t start. Try again.') :
                connecting ? 'Your game session has ended.' :
                reply.state === 'offline' ? 'Play is currently offline.' :
                reply.state === 'full' ? 'The queue is full.' : 'Your turn expired.';
            setAction('retry', 'Try again');
        }
    }

    function queueEndpoint(result) {
        if ((result.state === 'starting' || result.state === 'ready') &&
            /^https:\/\/(?:[a-z0-9-]+\.trycloudflare\.com|stream(?:-2)?\.creativejack\.xyz)$/.test(result.endpoint)) {
            return new URL('/jackcity-queue', result.endpoint);
        }
        return null;
    }

    function useEndpoint(queue, host) {
        endpoint = queue;
        signalling = new URL(host);
        signalling.protocol = 'wss:';
    }

    async function offerOverflow(reply) {
        if (!overflowWakeUrl || usingOverflow || reply.state !== 'waiting' || reply.position !== 1 ||
            Date.now() < nextOverflowCheck) return;
        nextOverflowCheck = Date.now() + 3000;

        let overflowEndpoint;
        let reservation;
        try {
            const response = await fetch(overflowWakeUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain' },
                body: JSON.stringify({ ticket }),
                cache: 'no-store',
                signal: AbortSignal.timeout(4000),
            });
            if (!response.ok || finished) return;
            const result = await response.json();
            overflowStarting = result.state === 'starting';
            overflowEndpoint = queueEndpoint(result);
            if (!overflowEndpoint) return;
            reservation = await request('join', false, overflowEndpoint, null);
            if (reservation.state !== 'ready' || finished) return;

            // A primary slot may have opened while the overflow server was responding.
            const primary = await request('status');
            if (finished) return;
            if (primary.state !== 'waiting' || primary.position !== 1) {
                showState(primary);
                return;
            }

            const primaryEndpoint = endpoint;
            const primaryTicket = ticket;
            useEndpoint(overflowEndpoint, result.endpoint);
            ticket = reservation.id;
            usingOverflow = true;
            showState(reservation);
            request('leave', true, primaryEndpoint, primaryTicket).catch(() => {});
        } catch {
            // Keep the visitor in the primary queue if the overflow server is unavailable.
        } finally {
            if (!usingOverflow && reservation?.id) {
                request('leave', true, overflowEndpoint, reservation.id).catch(() => {});
            }
        }
    }

    async function refresh(command) {
        clearTimeout(poll);
        try {
            const reply = await request(command);
            showState(reply);
            if (!finished) await offerOverflow(reply);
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
        finished = true;
        clearTimeout(poll);
        if (ticket) request('leave', true).catch(() => {});
        if (parent === window) location.assign(`${coverPath}?exited=1`);
        else notify('jackcity-exit-game');
    }

    player.setSignallingUrlBuilder(() => {
        signalling.searchParams.set('queue', ticket);
        return signalling.href;
    });
    function showResumeVideo() {
        if (finished || firstFrame || !connecting || manualPlayback) return;
        const video = document.getElementById('streamingVideo');
        if (!video?.srcObject?.getVideoTracks().length) return;
        showPanel();
        status.textContent = 'Tap to start the game video.';
        setAction('play-video', 'Start video');
    }

    async function retryConnection() {
        setAction();
        status.textContent = 'Reconnecting…';
        finished = true;
        clearTimeout(poll);
        clearTimeout(playbackHint);
        clearTimeout(playbackTimeout);
        try {
            if (ticket) await request('leave');
        } catch {
            // A closed connection also releases the slot on the server.
        } finally {
            player.disconnect();
            location.reload();
        }
    }

    function startVideoFromTap() {
        const video = document.getElementById('streamingVideo');
        if (!video?.srcObject?.getVideoTracks().length) {
            void retryConnection();
            return;
        }
        manualPlayback = true;
        status.textContent = 'Starting game video…';
        setAction();
        video.muted = true;
        video.playsInline = true;
        player.config.setFlagEnabled('StartVideoMuted', true);
        // Call the native video API within the tap so Safari can use its activation.
        video.play().then(() => {
            if (!finished) player.play();
        }, () => {
            if (finished || firstFrame) return;
            status.textContent = 'Safari couldn’t start the video. Try reconnecting.';
            setAction('retry', 'Reconnect');
        });
        waitForVideo(12_000);
    }
    player.addEventListener('playStreamRejected', showResumeVideo);
    player.addEventListener('webRtcFailed', () => {
        if (connecting && !firstFrame && !finished) {
            if (ticket) request('leave', true).catch(() => {});
            showState({ state: 'no-video' });
        }
    });
    player.addEventListener('webRtcConnected', () => {
        const heading = portrait?.querySelector('[role="status"]');
        if (heading) heading.textContent = 'Waiting for game video…';
    });
    function checkFirstFrame(event) {
        const video = event.target;
        if (video.id !== 'streamingVideo' || !video.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.paused || firstFrame || finished) return;
        firstFrame = true;
        clearTimeout(playbackTimeout);
        clearTimeout(playbackHint);
        portrait?.remove();
        panel.hidden = true;
        notify('jackcity-video-playing');
    }
    for (const event of ['playing', 'loadeddata', 'timeupdate']) {
        document.addEventListener(event, checkFirstFrame, true);
    }
    player.addEventListener('webRtcDisconnected', () => {
        if (!finished && connecting) {
            if (ticket) request('leave', true).catch(() => {});
            showState({ state: 'ended' });
        }
    });
    action.addEventListener('click', () => {
        if (actionName === 'continue') refresh('continue');
        else if (actionName === 'retry') void retryConnection();
        else if (actionName === 'enter') enterGame();
        else if (actionName === 'play-video') startVideoFromTap();
    });
    leave.addEventListener('click', exit);
    window.addEventListener('pagehide', () => {
        finished = true;
        if (ticket) navigator.sendBeacon(endpoint, JSON.stringify({ action: 'leave', id: ticket }));
    }, { once: true });
    const selectorOwnsLoading = parent !== window && new URLSearchParams(location.search).get('selector') === '1';
    function showPortrait(message) {
        if (selectorOwnsLoading) return;
        portrait?.remove();
        portrait = document.createElement('section');
        portrait.className = 'jackcity-startup-portrait';
        portrait.innerHTML = `
            <div class="startup-heading">
                <h1>Choose Player</h1>
                <p class="startup-status" role="status">${message}</p>
                <progress class="startup-progress" aria-label="Loading JACKCITY"></progress>
                <p class="startup-note">A cold start can take a minute or more.</p>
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
    }
    async function wakeGame() {
        notify('jackcity-wake-in-progress');
        showPortrait('Starting the Sydney server…');
        let candidate;
        try {
            const cached = JSON.parse(sessionStorage.getItem('jackcity-warm-endpoint'));
            if (cached && Date.now() - cached.at < 60_000 && queueEndpoint(cached)) candidate = cached;
        } catch {
            // The lobby can always discover the endpoint directly.
        }

        let method = candidate ? 'GET' : 'POST';
        let nextDiscovery = 0;
        let discovering = false;
        let joined = false;
        const timeoutAt = Date.now() + 480_000;

        async function discoverEndpoint() {
            discovering = true;
            try {
                const response = await fetch(wakeUrl, {
                    method,
                    cache: 'no-store',
                    signal: AbortSignal.timeout(12_000),
                });
                if (!response.ok || finished || joined) return;
                const result = await response.json();
                method = result.state === 'offline' ? 'POST' : 'GET';
                if (queueEndpoint(result)) candidate = result;
                else if (result.state === 'offline') candidate = undefined;
            } catch {
                // Discovery can retry while the browser checks an already known endpoint.
            } finally {
                nextDiscovery = Date.now() + 3000;
                discovering = false;
            }
        }

        while (!finished && Date.now() < timeoutAt) {
            if (!discovering && Date.now() >= nextDiscovery) void discoverEndpoint();
            const found = candidate;
            if (found) {
                const queue = queueEndpoint(found);
                try {
                    const reply = await request('join', false, queue, null);
                    if (finished || Date.now() >= timeoutAt) {
                        if (reply.id) request('leave', true, queue, reply.id).catch(() => {});
                        if (finished) return;
                        break;
                    }
                    if (['ready', 'waiting', 'full'].includes(reply.state)) {
                        joined = true;
                        useEndpoint(queue, found.endpoint);
                        showState(reply);
                        if (!finished) poll = setTimeout(() => refresh('status'), 1000);
                        return;
                    }
                    portrait.querySelector('.startup-status').textContent = 'Waiting for the game to start…';
                } catch {
                    // The tunnel can be published before the browser can reach it.
                }
            }
            await new Promise(resolve => setTimeout(resolve, 1500));
        }
        if (finished) return;
        status.textContent = 'The Sydney server took too long to start.';
        setAction('retry', 'Try again');
        showPanel();
    }

    if (wakeUrl) wakeGame();
    else refresh('join');
}
