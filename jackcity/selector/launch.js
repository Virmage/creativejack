const play = document.querySelector('.mode.game');
const game = document.querySelector('dialog.game');
const stream = game.querySelector('.stream');
const loading = game.querySelector('.loading');
const status = loading.querySelector('strong');
const progress = loading.querySelector('progress');
const note = loading.querySelector('.loading-note');
const retry = loading.querySelector('.retry');
const music = document.querySelector('.opening-music');
const playerUrl = new URL(play.href);
playerUrl.searchParams.set('selector', '1');
const touch = new URLSearchParams(location.search).get('touch');
if (touch === '1') playerUrl.searchParams.set('touch', touch);

let player;
let connectionTimer;
let progressTimer;

function startProgress() {
    clearInterval(progressTimer);
    const startedAt = performance.now();
    progress.value = 0;
    progressTimer = setInterval(() => {
        progress.value = Math.min(90, (performance.now() - startedAt) / 1200);
    }, 500);
}

function hideLoading() {
    clearInterval(progressTimer);
    loading.hidden = true;
}
let videoPlaying = false;

function showLoading(message) {
    status.textContent = message;
    loading.hidden = false;
    progress.hidden = false;
    note.hidden = false;
    retry.hidden = true;
}

function showConnectionError() {
    showLoading('The game connection didn’t start.');
    clearInterval(progressTimer);
    progress.hidden = true;
    note.hidden = true;
    retry.hidden = false;
    music.pause();
}

function startPlayer() {
    clearTimeout(connectionTimer);
    videoPlaying = false;
    showLoading('Starting the Sydney server…');
    startProgress();
    player = document.createElement('iframe');
    player.title = 'JACKCITY streaming player';
    player.allow = 'autoplay; fullscreen; gamepad';
    player.referrerPolicy = 'strict-origin-when-cross-origin';
    player.src = playerUrl.href;
    stream.replaceChildren(player);
    connectionTimer = setTimeout(showConnectionError, 30_000);
    music.volume = 0.58;
    music.play().catch(() => {});
}

play.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (game.open) return;
    game.showModal();
    startPlayer();
});

window.addEventListener('message', event => {
    if (!game.open || event.origin !== playerUrl.origin || event.source !== player?.contentWindow) return;
    switch (event.data?.type) {
        case 'jackcity-wake-in-progress':
            if (videoPlaying) break;
            if (loading.hidden) startProgress();
            clearTimeout(connectionTimer);
            showLoading('Starting the Sydney server…');
            break;
        case 'jackcity-stream-connecting':
            if (videoPlaying) break;
            clearTimeout(connectionTimer);
            if (loading.hidden) startProgress();
            showLoading('Connecting game video…');
            break;
        case 'jackcity-queue-open':
            clearTimeout(connectionTimer);
            hideLoading();
            music.pause();
            break;
        case 'jackcity-video-playing':
        case 'jackcity-player-selection':
            clearTimeout(connectionTimer);
            videoPlaying = true;
            hideLoading();
            player.focus();
            break;
        case 'jackcity-district-entered':
            clearTimeout(connectionTimer);
            videoPlaying = true;
            hideLoading();
            music.pause();
            break;
        case 'jackcity-exit-game':
            game.close();
            break;
        case 'jackcity-stream-error':
            clearTimeout(connectionTimer);
            showConnectionError();
            break;
    }
});

retry.addEventListener('click', startPlayer);
game.querySelector('.game-action').addEventListener('click', () => game.close());
game.addEventListener('cancel', event => event.preventDefault());
game.addEventListener('close', () => {
    clearTimeout(connectionTimer);
    stream.replaceChildren();
    hideLoading();
    player = undefined;
    music.pause();
    music.currentTime = 0;
    play.focus();
});
