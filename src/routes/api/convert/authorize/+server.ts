import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { checkConversionLimit, type Plan } from '$lib/server/usage';
import { authenticateApiRequest } from '$lib/server/api-auth';
import mongoDbClient from '$lib/db/mongo';

export const POST: RequestHandler = async ({ request, locals }) => {
	const db = (await mongoDbClient).db();
	let userId: string;

	if (locals.user) {
		userId = locals.user.id;
	} else {
		const auth = await authenticateApiRequest(request);
		if (!auth.authenticated) error(auth.status as 401, auth.error);
		userId = auth.userId;
	}

	const userDoc = await db.collection('users').findOne({ _id: userId as any });
	const plan: Plan = (userDoc?.plan as Plan) ?? 'free';

	const { allowed, reason } = await checkConversionLimit(userId, plan);
	if (!allowed) {
		if (reason === 'free_limit_reached') {
			error(402, 'Free conversion limit reached. Upgrade to Pro for more conversions.');
		}
		error(429, 'Hourly conversion limit reached. Please try again later.');
	}

	const conversions = db.collection('conversions');
	const result = await conversions.insertOne({
		userId,
		source: 'web',
		createdAt: new Date(),
		pendingExpiresAt: new Date(Date.now() + 10 * 60 * 1000)
	});

	return json({ conversionId: result.insertedId.toString() });
};
