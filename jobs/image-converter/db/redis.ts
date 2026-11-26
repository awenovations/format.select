import { createClient } from 'redis';

const { REDIS_URI: url } = process.env;

export const initRedis = async () => {
	// Ping regularly so idle connections aren't dropped by the Redis server or load balancer.
	const publisher = createClient({ url, pingInterval: 30_000 });
	const subscriber = createClient({ url, pingInterval: 30_000 });

	publisher.on('error', (err) => console.error('Publisher Error:', err));
	subscriber.on('error', (err) => console.error('Subscriber Error:', err));

	await Promise.all([publisher.connect(), subscriber.connect()]);

	return { publisher, subscriber };
};
