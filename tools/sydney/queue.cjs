const { randomUUID } = require('node:crypto');
const express = require('express');

function mountQueue(app, options, getServer, clock = Date.now) {
    const visitors = new Map();
    const waiting = [];
    const reservations = new Map();
    const allowedOrigin = 'https://creativejack.xyz';

    function availableStreamers() {
        return (getServer()?.streamerRegistry.streamers ?? [])
            .filter(streamer => streamer.streaming)
            .slice(0, 2);
    }

    function online() {
        return availableStreamers().length > 0;
    }

    function release(ticket, close = false) {
        visitors.delete(ticket.id);
        const index = waiting.indexOf(ticket);
        if (index >= 0) waiting.splice(index, 1);
        if (ticket.streamer) reservations.delete(ticket.streamer);
        if (close) ticket.player?.protocol.disconnect();
    }

    function advance() {
        const now = clock();
        for (const ticket of visitors.values()) {
            if (ticket.deadline && now >= ticket.deadline) release(ticket, true);
            else if (!ticket.player && now - ticket.lastSeen >= 15_000) release(ticket);
            else if (ticket.player?.subscribedStreamer && !ticket.checkAt) ticket.checkAt = now + 300_000;
            else if (ticket.checkAt && now >= ticket.checkAt && !ticket.deadline) ticket.deadline = now + 10_000;
        }
        for (const ticket of reservations.values()) {
            if (!ticket.player && now >= ticket.offerExpires) release(ticket);
        }
        for (const streamer of availableStreamers()) {
            if (!waiting.length) break;
            if (reservations.has(streamer.streamerId) || streamer.subscribers.size) continue;
            const ticket = waiting.shift();
            ticket.streamer = streamer.streamerId;
            ticket.offerExpires = now + 20_000;
            reservations.set(ticket.streamer, ticket);
        }
    }

    const ticker = setInterval(advance, 250);
    ticker.unref();
    app.get('/jackcity-health', (_request, response) => {
        advance();
        response.set('Cache-Control', 'no-store').json({ ready: online(), visitors: visitors.size });
    });
    app.post('/jackcity-queue', express.text({ type: 'text/plain', limit: '1kb' }), (req, res) => {
        if (req.get('Origin') !== allowedOrigin) return res.sendStatus(403);
        res.set({ 'Access-Control-Allow-Origin': allowedOrigin, 'Cache-Control': 'no-store' });
        let input;
        try { input = JSON.parse(req.body); } catch { return res.sendStatus(400); }
        advance();
        let ticket = visitors.get(input?.id);
        if (!ticket && input?.action === 'join') {
            if (!online()) return res.json({ state: 'offline' });
            if (visitors.size >= 250) return res.json({ state: 'full' });
            ticket = { id: randomUUID(), lastSeen: clock() };
            visitors.set(ticket.id, ticket);
            waiting.push(ticket);
            advance();
        }
        if (!ticket) return res.json({ state: 'ended' });
        if (input.action === 'leave') {
            release(ticket, true);
            return res.json({ state: 'ended' });
        }
        ticket.lastSeen = clock();
        if (input.action === 'continue' && ticket.deadline) {
            ticket.deadline = undefined;
            ticket.checkAt = clock() + 300_000;
        }
        const state = ticket.deadline ? 'check' : ticket.player ? 'playing' :
            ticket.streamer ? 'ready' : online() ? 'waiting' : 'offline';
        res.json({
            state, id: ticket.id, streamer: ticket.streamer,
            position: state === 'waiting' ? waiting.indexOf(ticket) + 1 : undefined,
            seconds: ticket.deadline ? Math.ceil((ticket.deadline - clock()) / 1000) : undefined,
        });
    });

    const previousVerifier = options.playerWsOptions?.verifyClient;
    options.playerWsOptions = {
        ...options.playerWsOptions,
        verifyClient(info) {
            advance();
            const id = new URL(info.req.url, 'http://localhost').searchParams.get('queue');
            const ticket = visitors.get(id);
            if (!ticket?.streamer || ticket.player ||
                !availableStreamers().some(streamer => streamer.streamerId === ticket.streamer)) return false;
            return !previousVerifier || previousVerifier(info);
        },
    };

    return server => {
        server.playerRegistry.on('added', playerId => {
            const player = server.playerRegistry.get(playerId);
            const id = player.request && new URL(player.request.url, 'http://localhost').searchParams.get('queue');
            const ticket = visitors.get(id);
            if (!ticket?.streamer) return;
            ticket.player = player;
            const subscribe = player.subscribe.bind(player);
            player.subscribe = () => subscribe(ticket.streamer);
        });
        server.playerRegistry.on('removed', playerId => {
            for (const ticket of reservations.values()) {
                if (ticket.player?.playerId === playerId) release(ticket);
            }
        });
        return () => clearInterval(ticker);
    };
}

module.exports = { mountQueue };
