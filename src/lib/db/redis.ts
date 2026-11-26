import { createClient } from 'redis';
import { env } from '$env/dynamic/private';

export const initRedis = async () => {
	// Ping regularly so idle connections aren't dropped by the Redis server or load balancer.
	const publisher = createClient({ url: env.REDIS_URI, pingInterval: 30_000 });
	const subscriber = createClient({ url: env.REDIS_URI, pingInterval: 30_000 });

	publisher.on('error', (err) => console.error('Redis Publisher Error:', err));
	subscriber.on('error', (err) => console.error('Redis Subscriber Error:', err));

	await Promise.all([publisher.connect(), subscriber.connect()]);

	const quit = async () => {
		await Promise.all([publisher.quit(), subscriber.quit()]);
	};

	return { publisher, subscriber, quit };
};
