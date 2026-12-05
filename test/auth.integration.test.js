import { beforeAll, afterAll, expect, test } from '@jest/globals';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import request from 'supertest';
import Member from '../src/models/member.model.js';
import Task from '../src/models/task.model.js';

let app;
let sessionStore;
let member;
const password = 'test-password-123';

beforeAll(async () => {
    // Check before importing app: its session store opens a database connection.
    if (process.env.NODE_ENV !== 'test'
        || new URL(process.env.MONGODB_URI).pathname !== '/family_week_test') {
        throw new Error('Integration tests require NODE_ENV=test and family_week_test');
    }

    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    ({ default: app } = await import('../src/app.js'));
    ({ sessionStore } = await import('../src/middlewares/session.middleware.js'));

    member = await Member.create({
        name: 'Test planner',
        login: `test-${new mongoose.Types.ObjectId()}`,
        passwordHash: await bcrypt.hash(password, 12),
        role: 'planner',
    });
});

afterAll(async () => {
    try {
        if (member) {
            await mongoose.connection.collection('sessions').deleteMany({
                session: { $regex: member.id },
            });
            await Member.deleteOne({ _id: member._id });
        }
    } finally {
        try {
            if (sessionStore) await sessionStore.close();
        } finally {
            await mongoose.disconnect();
        }
    }
});

test('login sets a session cookie and /auth/me recognizes the participant', async () => {
    const agent = request.agent(app);
    const expectedMember = { id: member.id, name: member.name, role: member.role };

    const login = await agent.post('/api/v1/auth/login')
        .send({ login: member.login, password })
        .expect(200);

    expect(login.body).toEqual(expectedMember);
    expect(login.headers['set-cookie']).toEqual(expect.arrayContaining([
        expect.stringMatching(/^connect\.sid=.*HttpOnly.*SameSite=Lax/),
    ]));

    const currentMember = await agent.get('/api/v1/auth/me').expect(200);
    expect(currentMember.body).toEqual(expectedMember);
});

test('protected routes reject requests without a session', async () => {
    for (const path of ['/api/v1/auth/me', '/api/v1/members']) {
        const response = await request(app).get(path).expect(401);
        expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
});

test('planner access follows the current role in the database', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ login: member.login, password }).expect(200);
    await agent.get('/api/v1/members').expect(200);

    try {
        await Member.updateOne({ _id: member._id }, { role: 'member' });
        const me = await agent.get('/api/v1/auth/me').expect(200);
        expect(me.body.role).toBe('member');
        const response = await agent.get('/api/v1/members').expect(403);
        expect(response.body.error.code).toBe('FORBIDDEN');
    } finally {
        await Member.updateOne({ _id: member._id }, { role: 'planner' });
    }
});

test('protected routes reject a session belonging to a deleted participant', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ login: member.login, password }).expect(200);
    const original = await Member.findById(member._id).select('+passwordHash').lean();

    try {
        await Member.deleteOne({ _id: member._id });
        for (const path of ['/api/v1/auth/me', '/api/v1/members']) {
            const response = await agent.get(path).expect(401);
            expect(response.body.error.code).toBe('UNAUTHENTICATED');
        }
    } finally {
        await Member.create(original);
    }
});

test.each(['wrong password', 'unknown login'])(
    'login rejects %s without creating an authenticated session',
    async (scenario) => {
        const agent = request.agent(app);
        const credentials = scenario === 'wrong password'
            ? { login: member.login, password: 'incorrect-password' }
            : { login: `unknown-${member.id}`, password };

        const response = await agent.post('/api/v1/auth/login')
            .send(credentials)
            .expect(401);

        expect(response.body).toEqual({
            error: {
                code: 'INVALID_CREDENTIALS',
                message: 'Неверный логин или пароль',
            },
        });
        expect(response.headers['set-cookie']).toBeUndefined();

        const currentMember = await agent.get('/api/v1/auth/me').expect(401);
        expect(currentMember.body.error.code).toBe('UNAUTHENTICATED');
    },
);

test('only the current assignee can change task completion', async () => {
    const participants = [];
    let taskId;
    const planner = request.agent(app);
    const date = '2026-12-06';
    const range = { from: date, to: date };

    try {
        for (const name of ['First assignee', 'Second assignee']) {
            const participant = await Member.create({
                name,
                login: `test-${new mongoose.Types.ObjectId()}`,
                passwordHash: await bcrypt.hash(password, 12),
                role: 'member',
            });
            participants.push(participant);
        }

        const [first, second] = participants;
        const firstAgent = request.agent(app);
        const secondAgent = request.agent(app);
        await planner.post('/api/v1/auth/login').send({ login: member.login, password }).expect(200);
        await firstAgent.post('/api/v1/auth/login').send({ login: first.login, password }).expect(200);
        await secondAgent.post('/api/v1/auth/login').send({ login: second.login, password }).expect(200);

        const created = await planner.post('/api/v1/tasks')
            .send({ title: 'Test task', date, assigneeId: first.id })
            .expect(201);
        taskId = created.body.id;
        const completion = `/api/v1/me/tasks/${taskId}/completion`;

        const myTasks = await firstAgent.get('/api/v1/me/tasks').query(range).expect(200);
        expect(myTasks.body).toContainEqual(created.body);
        await secondAgent.get('/api/v1/me/tasks').query(range).expect(200, []);
        await request(app).patch(completion).send({ done: true }).expect(401);
        await firstAgent.patch(completion).send({ done: 'true' }).expect(400);
        await firstAgent.patch(completion).send({ done: true, assigneeId: first.id }).expect(400);
        await firstAgent.patch('/api/v1/me/tasks/invalid/completion').send({ done: true }).expect(400);
        const forbidden = await secondAgent.patch(completion).send({ done: true }).expect(404);
        expect(forbidden.body.error.code).toBe('TASK_NOT_FOUND');

        for (const done of [true, true, false, true]) {
            const response = await firstAgent.patch(completion).send({ done }).expect(200);
            expect(response.body).toMatchObject({ id: taskId, assigneeId: first.id, done });
        }

        const plan = await planner.get('/api/v1/tasks').query(range).expect(200);
        expect(plan.body).toContainEqual(expect.objectContaining({ id: taskId, done: true }));

        await Promise.all([
            planner.patch(`/api/v1/tasks/${taskId}`).send({ assigneeId: second.id }).expect(200),
            firstAgent.patch(completion).send({ done: true })
                .expect(response => expect([200, 404]).toContain(response.status)),
        ]);
        await firstAgent.get('/api/v1/me/tasks').query(range).expect(200, []);
        await firstAgent.patch(completion).send({ done: true }).expect(404);
        const newTasks = await secondAgent.get('/api/v1/me/tasks').query(range).expect(200);
        expect(newTasks.body).toEqual([
            expect.objectContaining({ id: taskId, assigneeId: second.id, done: false }),
        ]);
    } finally {
        if (taskId) await Task.deleteOne({ _id: taskId });
        for (const participant of participants) {
            await mongoose.connection.collection('sessions').deleteMany({
                session: { $regex: participant.id },
            });
            await Member.deleteOne({ _id: participant._id });
        }
    }
});
