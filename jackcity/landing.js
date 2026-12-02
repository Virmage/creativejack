const play = document.querySelector('.play');
async function warmSydney(wakeUrl) {
    const expires = Date.now() + 480_000;
    let method = 'POST';
    while (Date.now() < expires && !document.querySelector('.game')?.open) {
        try {
            const response = await fetch(wakeUrl, {
                method,
                keepalive: method === 'POST',
                cache: 'no-store',
                signal: AbortSignal.timeout(12_000),
            });
            if (response.ok) {
                const { state, endpoint } = await response.json();
                if (/^https:\/\/(?:[a-z0-9-]+\.trycloudflare\.com|stream(?:-2)?\.creativejack\.xyz)$/.test(endpoint)) {
                    try {
                        sessionStorage.setItem('jackcity-warm-endpoint', JSON.stringify({state, endpoint, at: Date.now()}));
                    } catch {
                        // Private browsing can restrict storage.
                    }
                    if (!document.querySelector('link[data-jackcity-preconnect]')) {
                        const link = document.createElement('link');
                        link.rel = 'preconnect';
                        link.href = endpoint;
                        link.dataset.jackcityPreconnect = '';
                        document.head.append(link);
                    }
                    return;
                }
                if (state === 'ready') return;
                method = state === 'offline' ? 'POST' : 'GET';
            }
        } catch {
            // A temporary network failure should not interrupt the intro.
        }
        await new Promise(resolve => setTimeout(resolve, 5000));
    }
}
if (play.dataset.wakeUrl) warmSydney(play.dataset.wakeUrl);
const playLabel = play.querySelector('.play-label');
const game = document.querySelector('.game');
const stream = game.querySelector('.stream');
const playerLoading = game.querySelector('.player-loading');
const status = game.querySelector('.opening-status');
const recovery = game.querySelector('.stream-recovery');
const leaveGame = game.querySelector('.exit-game');
let connectionTimer;
const fullscreen = game.querySelector('.fullscreen-game');
const openingCue = document.querySelector('.opening-music');
openingCue.src = new URL('./opening.m4a', document.currentScript?.src ?? location.href);
openingCue.volume = 0.58;
const destination = new URL(play.href);
const hostedPlayer = destination.origin === location.origin
    && /^\/play-jackcity(?:\.html)?\/?$/.test(destination.pathname);
const options = new URLSearchParams(location.search);
if (hostedPlayer) {
    destination.searchParams.set('autostart', '1');
    if (options.get('touch') === '1') destination.searchParams.set('touch', '1');
    if (!destination.searchParams.has('share') && /^\/jackcity-preview(?:\.html)?\/?$/.test(location.pathname)) {
        const shareId = options.get('share');
        if (shareId) destination.searchParams.set('share', shareId);
    }
}
if (destination.origin === location.origin && /\/player(?:\.html)?\/?$/.test(destination.pathname)) {
    destination.searchParams.set('AutoConnect', 'true');
    destination.searchParams.set('AutoPlayVideo', 'true');
    if (options.get('touch') === '1') destination.searchParams.set('touch', '1');
}
play.href = destination.href;
const directPlayer = game.querySelector('.direct-stream');
let useDirectMobilePlayer = false;
if (destination.origin === location.origin && /\/player(?:\.html)?\/?$/.test(destination.pathname) &&
    (matchMedia('(any-pointer: coarse)').matches || options.get('touch') === '1')) {
    const directDestination = new URL(destination);
    directDestination.searchParams.set('touch', '1');
    directDestination.searchParams.set('manual', '1');
    play.href = directPlayer.href = directDestination.href;
    useDirectMobilePlayer = true;
    directPlayer.hidden = false;
}

let exited = options.get('exited') === '1';
const contact = document.querySelector('.contact');
function showCoverActions() {
    playLabel.textContent = exited ? 'Play again' : 'Play';
    if (exited) {
        const entry = play.parentElement;
        entry.classList.add('exit-cover');
        if (contact.nextElementSibling !== play) {
            entry.insertBefore(contact, play);
        }
    }
}
showCoverActions();
function endOpening() {
    status.hidden = true;
    playerLoading.hidden = true;
    showCoverActions();
    delete game.dataset.opening;
}
function playOpeningMusic() {
    openingCue.play().catch(() => {});
}
function stopOpeningMusic() {
    openingCue.pause();
    openingCue.currentTime = 0;
}

play.addEventListener('click', event => {
    if (useDirectMobilePlayer || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    game.showModal();
    connectPlayer();
    playOpeningMusic();
});
function connectPlayer() {
    playerLoading.hidden = !play.dataset.wakeUrl;
    recovery.hidden = true;
    clearTimeout(connectionTimer);
    connectionTimer = setTimeout(showStreamRecovery, 12_000);
    const player = document.createElement('iframe');
    player.title = 'JACKCITY streaming player';
    player.allow = 'autoplay; fullscreen; gamepad';
    player.src = play.href;
    if (hostedPlayer) {
        game.dataset.opening = '';
        playLabel.textContent = 'Starting…';
        status.hidden = false;
    }
    stream.replaceChildren(player);
}
function showStreamRecovery() {
    if (!game.open) return;
    endOpening();
    stopOpeningMusic();
    recovery.hidden = false;
}
game.querySelector('.retry-stream').addEventListener('click', () => {
    connectPlayer();
    playOpeningMusic();
});
document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Enter' || event.repeat || game.open ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.target.closest?.('a, button, input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    play.click();
});

window.addEventListener('message', event => {
    const player = stream.querySelector('iframe');
    if (!player || event.source !== player.contentWindow || event.origin !== destination.origin) return;
    if (event.data?.type === 'jackcity-wake-in-progress') {
        clearTimeout(connectionTimer);
        recovery.hidden = true;
        endOpening();
    } else if (event.data?.type === 'jackcity-queue-open') {
        clearTimeout(connectionTimer);
        recovery.hidden = true;
        endOpening();
        stopOpeningMusic();
    } else if (event.data?.type === 'jackcity-video-playing') {
        clearTimeout(connectionTimer);
        recovery.hidden = true;
        endOpening();
        fullscreen.hidden = !document.fullscreenEnabled;
        player.focus();
    } else if (event.data?.type === 'jackcity-exit-game' && game.open) {
        exited = true;
        game.close();
    } else if (event.data?.type === 'jackcity-district-entered') {
        stopOpeningMusic();
    } else if (event.data?.type === 'jackcity-player-selection' && game.open) {
        playOpeningMusic();
    } else if (event.data?.type === 'jackcity-stream-error') {
        clearTimeout(connectionTimer);
        showStreamRecovery();
    }
});

fullscreen.addEventListener('click', async () => {
    if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
    }
    try {
        await document.documentElement.requestFullscreen({keyboardLock: 'browser'});
        // Older Chromium versions use the separate keyboard lock API.
        await navigator.keyboard?.lock?.(['Escape']);
    } catch {
        // The player already fills the viewport if native fullscreen is unavailable.
    }
});
document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    fullscreen.textContent = active ? 'Windowed' : 'Fullscreen';
    if (!active) navigator.keyboard?.unlock?.();
});

leaveGame.addEventListener('click', () => game.close());
game.addEventListener('cancel', event => event.preventDefault());
game.addEventListener('close', () => {
    clearTimeout(connectionTimer);
    recovery.hidden = true;
    stream.replaceChildren();
    fullscreen.hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    endOpening();
    stopOpeningMusic();
    (exited ? contact : play).focus({preventScroll: true});
});
