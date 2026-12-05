import { Router } from 'express';
import { authenticate } from '../middlewares/auth.middleware.js';
import {
    validateCompletion,
    validateTaskDateRange,
    validateTaskId,
} from '../middlewares/validation.middleware.js';
import { getMyTasks, updateCompletion } from '../controllers/task.controller.js';

const router = Router();

router.get('/tasks', authenticate, validateTaskDateRange, getMyTasks);
router.patch('/tasks/:id/completion', authenticate, validateTaskId, validateCompletion, updateCompletion);

export default router;
