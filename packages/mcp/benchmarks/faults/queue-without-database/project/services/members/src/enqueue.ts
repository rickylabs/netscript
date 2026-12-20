import { createQueue, QueueProvider } from '@netscript/queue';

const queue = createQueue<{ id: string }>('invitations', { provider: QueueProvider.Postgres });
await queue.enqueue({ id: 'invitation-1' });
