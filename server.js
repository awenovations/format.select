import { handler } from './build/handler.js';
import { createServer } from 'node:http';
import winston from 'winston';
import express from 'express';
import { Server } from 'socket.io';
import { createClient } from 'redis';
import { createShardedAdapter } from '@socket.io/redis-adapter';

const logger = winston.createLogger({
	level: 'info',
	format: winston.format.combine(
		winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
		winston.format.errors({ stack: true }),
		winston.format.colorize(),
		winston.format.printf(({ timestamp, level, message, stack }) => {
			return `${timestamp} [${level}]: ${stack || message}`;
		})
	),
	transports: [
		new winston.transports.Console({
			handleExceptions: true
		})
	],
	exitOnError: false
});

const app = express();

app.use((req, res, next) => {
	const start = Date.now();

	res.on('finish', () => {
		const duration = Date.now() - start;
		logger.info(`${req.method} ${req.url} ${res.statusCode} ${duration}ms`, {
			ip: req.ip,
			query: req.query,
			body: req.body
		});
	});

	next();
});

app.use((req, res, next) => {
	res.setHeader('Access-Control-Allow-Origin', '*');
	res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
	res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
	if (req.method === 'OPTIONS') {
		return res.sendStatus(200);
	}
	next();
});

// Defense in depth for Node2Shell (CVE-2026-111497): never accept Brotli-encoded request bodies.
app.use((req, res, next) => {
	const encoding = String(req.headers['content-encoding'] || '').toLowerCase();
	if (encoding.split(',').some((e) => e.trim() === 'br')) {
		return res.status(415).send('Unsupported Content-Encoding');
	}
	next();
});

app.use(handler);

const server = createServer(app);

// Socket.IO setup with Redis adapter
async function startWebsocketServer(httpServer) {
	const redisUrl = process.env.REDIS_URI;

	// Always create the Socket.IO server so /events/ requests are handled
	const io = new Server(httpServer, { path: '/events/' });

	// Optionally attach Redis adapter for multi-process support
	if (redisUrl) {
		try {
			// Ping regularly so idle connections aren't dropped (duplicate() inherits this).
			const pubClient = createClient({ url: redisUrl, pingInterval: 30_000 });
			const subClient = pubClient.duplicate();

			pubClient.on('error', (err) => console.error('[Socket.IO] Redis pub error:', err.message));
			subClient.on('error', (err) => console.error('[Socket.IO] Redis sub error:', err.message));

			await Promise.all([pubClient.connect(), subClient.connect()]);

			io.adapter(createShardedAdapter(pubClient, subClient));
			console.log('[Socket.IO] WebSocket server started with Redis adapter');
		} catch (err) {
			console.warn(`[Socket.IO] Could not connect to Redis, using in-memory adapter: ${err.message}`);
		}
	} else {
		console.warn('[Socket.IO] REDIS_URI not set, using in-memory adapter');
	}

	io.on('connection', (socket) => {
		socket.on('register', async (userId) => {
			socket.join(userId);

			if (!redisUrl) return;

			let jobRedis = null;
			try {
				jobRedis = createClient({ url: redisUrl, pingInterval: 30_000 });
				jobRedis.on('error', (err) => console.error('[Socket.IO] Redis job error:', err.message));
				await jobRedis.connect();

				jobRedis.subscribe(`progress:${userId}`, (message) => {
					const data = JSON.parse(message);
					socket.emit('conversion-progress', data);
				});

				socket.on('disconnect', async () => {
					if (jobRedis) {
						await jobRedis.unsubscribe(`progress:${userId}`).catch(() => {});
						await jobRedis.quit().catch(() => {});
					}
				});
			} catch (err) {
				console.warn(`[Socket.IO] Could not subscribe to progress for ${userId}: ${err.message}`);
			}
		});
	});
}

startWebsocketServer(server);

const port = process.env.PORT || 3000;
server.listen(port, () => {
	console.log(`Server running on http://localhost:${port}`);
});
