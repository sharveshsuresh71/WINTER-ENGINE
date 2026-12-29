/**
 * Helper class to push actions to a pool of workers.
 */
export class WorkerPool {
    /**
     * Constructor
     * @param workers Array of workers to use for actions
     */
    constructor(workers) {
        this._pendingActions = new Array();
        this._workerInfos = workers.map((worker) => ({
            workerPromise: Promise.resolve(worker),
            idle: true,
        }));
    }
    /**
     * Terminates all workers and clears any pending actions.
     */
    dispose() {
        for (const workerInfo of this._workerInfos) {
            // eslint-disable-next-line @typescript-eslint/no-floating-promises, github/no-then
            workerInfo.workerPromise.then((worker) => {
                worker.terminate();
            });
        }
        this._workerInfos.length = 0;
        this._pendingActions.length = 0;
    }
    /**
     * Pushes an action to the worker pool. If all the workers are active, the action will be
     * pended until a worker has completed its action.
     * @param action The action to perform. Call onComplete when the action is complete.
     * @param _onError Called instead of the action when the worker created for it fails to initialize (AutoReleaseWorkerPool)
     */
    push(action, _onError) {
        if (!this._executeOnIdleWorker(action)) {
            this._pendingActions.push(action);
        }
    }
    _executeOnIdleWorker(action) {
        for (const workerInfo of this._workerInfos) {
            if (workerInfo.idle) {
                this._execute(workerInfo, action);
                return true;
            }
        }
        return false;
    }
    _execute(workerInfo, action) {
        workerInfo.idle = false;
        // eslint-disable-next-line @typescript-eslint/no-floating-promises, github/no-then
        workerInfo.workerPromise.then((worker) => {
            action(worker, () => {
                const nextAction = this._pendingActions.shift();
                if (nextAction) {
                    this._execute(workerInfo, nextAction);
                }
                else {
                    workerInfo.idle = true;
                }
            });
        });
    }
}
// the longest delay setTimeout holds: a longer one runs at once
const MaxTimeoutDelay = 0x7fffffff;
/**
 * Similar to the WorkerPool class except it creates and destroys workers automatically with a maximum of `maxWorkers` workers.
 * Workers are terminated when it is idle for at least `idleTimeElapsedBeforeRelease` milliseconds.
 */
export class AutoReleaseWorkerPool extends WorkerPool {
    constructor(maxWorkers, createWorkerAsync, options = AutoReleaseWorkerPool.DefaultOptions) {
        super([]);
        this._pendingOnErrors = new WeakMap();
        this._maxWorkers = maxWorkers;
        this._createWorkerAsync = createWorkerAsync;
        this._options = options;
    }
    /**
     * Pushes an action to the worker pool. The action runs on an idle worker if there is one; otherwise a worker is created for it
     * while the pool has fewer than its maximum, and otherwise it is queued until a worker becomes idle.
     * @param action The action to perform. Call onComplete when the action is complete.
     * @param onError Called instead of the action when the worker created for it fails to initialize (its promise rejects), or, once
     * the action was queued, when creating its worker throws. A worker that fails to initialize leaves the pool, and the next queued
     * action is dispatched again: to an idle worker, a new worker, or back to the queue. Creating a worker that throws during this
     * call still throws synchronously to the caller, even with onError.
     */
    push(action, onError) {
        if (onError) {
            // a function of its own for each submission, which keys its error callback while it waits in the queue
            const submittedAction = action;
            action = (worker, onComplete) => submittedAction(worker, onComplete);
            this._pendingOnErrors.set(action, onError);
        }
        this._submit(action, onError);
    }
    _submit(action, onError) {
        if (!this._executeOnIdleWorker(action)) {
            if (this._workerInfos.length < this._maxWorkers) {
                const workerInfo = {
                    workerPromise: this._createWorkerAsync(),
                    idle: false,
                };
                if (onError) {
                    // eslint-disable-next-line github/no-then
                    workerInfo.workerPromise = workerInfo.workerPromise.catch(async (error) => {
                        // A worker that failed to initialize runs no action: it leaves the pool, the submission gets the error, and the
                        // next pending action gets a worker of its own
                        const index = this._workerInfos.indexOf(workerInfo);
                        if (index !== -1) {
                            this._workerInfos.splice(index, 1);
                        }
                        onError(error);
                        this._submitNextPendingAction();
                        return await new Promise(() => { });
                    });
                }
                this._workerInfos.push(workerInfo);
                this._execute(workerInfo, action);
            }
            else {
                this._pendingActions.push(action);
            }
        }
    }
    _submitNextPendingAction() {
        let action;
        while ((action = this._pendingActions.shift())) {
            const onError = this._pendingOnErrors.get(action);
            try {
                this._submit(action, onError);
                return;
            }
            catch (error) {
                // its worker could not be created: the pending action gets the error, thrown asynchronously when it has no callback (as
                // a direct submission would throw it), and the next one is submitted
                if (onError) {
                    onError(error);
                }
                else {
                    setTimeout(() => {
                        throw error;
                    });
                }
            }
        }
    }
    _execute(workerInfo, action) {
        // Reset the idle timeout.
        if (workerInfo.timeoutId) {
            clearTimeout(workerInfo.timeoutId);
            delete workerInfo.timeoutId;
        }
        super._execute(workerInfo, (worker, onComplete) => {
            action(worker, () => {
                onComplete();
                if (workerInfo.idle && this._options.idleTimeElapsedBeforeRelease <= MaxTimeoutDelay) {
                    // Schedule the worker to be terminated after the elapsed time.
                    workerInfo.timeoutId = setTimeout(() => {
                        // eslint-disable-next-line @typescript-eslint/no-floating-promises, github/no-then
                        workerInfo.workerPromise.then((worker) => {
                            worker.terminate();
                        });
                        const indexOf = this._workerInfos.indexOf(workerInfo);
                        if (indexOf !== -1) {
                            this._workerInfos.splice(indexOf, 1);
                        }
                    }, this._options.idleTimeElapsedBeforeRelease);
                }
            });
        });
    }
}
/**
 * Default options for the constructor.
 * Override to change the defaults.
 */
AutoReleaseWorkerPool.DefaultOptions = {
    idleTimeElapsedBeforeRelease: 1000,
};
