import express from 'express';
import { errorHandler } from './middlewares/error.middleware.js';
import authRouter from './routes/auth.routes.js';
import memberRouter from './routes/member.routes.js';
import { sessionMiddleware } from './middlewares/session.middleware.js';
import taskRouter from './routes/task.routes.js';
import meRouter from './routes/me.routes.js';


const app = express();
app.use(express.json());

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});
app.use(sessionMiddleware);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/members', memberRouter);
app.use('/api/v1/tasks', taskRouter);
app.use('/api/v1/me', meRouter);
app.use(errorHandler);

export default app;
