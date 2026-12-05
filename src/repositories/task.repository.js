import Task from '../models/task.model.js';

export async function findTasksByDateRange(from, to) {
    return Task.find({
        date: {
            $gte: from,
            $lte: to,
        },
    })
        .sort({date: 1, _id: 1}).exec();
}

export async function createTask({title, date, assigneeId}) {
    return Task.create({
        title,
        date,
        assigneeId,
    });
}

export async function findById(id) {
    return Task.findById(id).exec();
}

export async function updateById(id, changes) {
    return Task.findByIdAndUpdate(
        id, {$set: changes},
        {
            returnDocument: 'after',
            runValidators: true,
        }).exec();
}

export async function deleteById(id) {
    return Task.findByIdAndDelete(id).exec();
}

export async function findTasksByAssigneeAndDateRange(assigneeId, from, to) {
    return Task.find({assigneeId, date: {$gte: from, $lte: to}}).sort({date: 1, _id: 1}).exec();
}
export async function updateCompletion(id, assigneeId, done) {
    return Task.findOneAndUpdate(
        { _id: id, assigneeId },
        { $set: { done } },
        {
            returnDocument: 'after',
            runValidators: true,
        },
    ).exec();
}