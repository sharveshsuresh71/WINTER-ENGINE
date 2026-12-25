import { Observable } from "../Misc/observable";
import { WebXRInputSource } from "./webXRInputSource";
import { WebXRMotionControllerManager } from "./motionController/webXRMotionControllerManager.pure";
/**
 * XR input used to track XR inputs such as controllers/rays
 */
export class WebXRInput {
    /**
     * Initializes the WebXRInput
     * @param xrSessionManager the xr session manager for this session
     * @param xrCamera the WebXR camera for this session. Mainly used for teleportation
     * @param _options = initialization options for this xr input
     */
    constructor(
    /**
     * the xr session manager for this session
     */
    xrSessionManager, 
    /**
     * the WebXR camera for this session. Mainly used for teleportation
     */
    xrCamera, _options = {}) {
        this.xrSessionManager = xrSessionManager;
        this.xrCamera = xrCamera;
        this._options = _options;
        /**
         * XR controllers being tracked
         */
        this.controllers = [];
        /**
         * Notified each time this input has disposed a controller (one it reported removed, or one it still listed when it
         * was disposed itself), whether or not that disposal threw. For a removal, this is the end of it: every subscriber of
         * onControllerRemovedObservable has been notified. Every observer is notified even if an earlier one throws.
         * @internal
         */
        this._onControllerDisposedObservable = new Observable();
        /**
         * The controller whose removal this input is reporting, from before onControllerRemovedObservable is notified until
         * the controller has been disposed; _onControllerDisposedObservable is notified with it right after. For a removal
         * reported from inside another one, the outer one. Null when no removal is in progress.
         * @internal
         */
        this._controllerBeingRemoved = null;
        this._currentXRSession = null;
        /**
         * Event when a controller has been connected/added
         */
        this.onControllerAddedObservable = new Observable();
        /**
         * Event when a controller has been removed/disconnected
         */
        this.onControllerRemovedObservable = new Observable();
        this._onInputSourcesChange = (event) => {
            this._addAndRemoveControllers(event.added, event.removed);
        };
        // Remove controllers when exiting XR
        const onSessionEnded = () => {
            this._removeAllControllers();
        };
        this._sessionEndedObserver = this.xrSessionManager._addMandatorySessionEndedObserver
            ? this.xrSessionManager._addMandatorySessionEndedObserver(onSessionEnded)
            : this.xrSessionManager.onXRSessionEnded.add(onSessionEnded);
        // The end observer above does not run if an earlier end observer throws (e.g. an application observer of a pointer up
        // that a feature delivers as it is detached). The session's cleanup, which runs whatever an end observer did, then
        // removes and disposes the controllers that are left. Once the end observer has run, there are none.
        this._sessionCleanupObserver = this.xrSessionManager._onSessionCleanupObservable.add(() => {
            if (this.controllers.length || this._currentXRSession) {
                this._removeAllControllers();
            }
        });
        this._sessionInitObserver = this.xrSessionManager.onXRSessionInit.add((session) => {
            this._currentXRSession = session;
            session.addEventListener("inputsourceschange", this._onInputSourcesChange);
        });
        this._frameObserver = this.xrSessionManager.onXRFrameObservable.add((frame) => {
            // Update controller pose info
            for (const controller of this.controllers) {
                controller.updateFromXRFrame(frame, this.xrSessionManager.referenceSpace, this.xrCamera, this.xrSessionManager);
            }
        });
        if (this._options.customControllersRepositoryURL) {
            WebXRMotionControllerManager.BaseRepositoryUrl = this._options.customControllersRepositoryURL;
        }
        WebXRMotionControllerManager.UseOnlineRepository = !this._options.disableOnlineControllerRepository;
        if (WebXRMotionControllerManager.UseOnlineRepository) {
            // pre-load the profiles list to load the controllers quicker afterwards
            try {
                // eslint-disable-next-line github/no-then
                WebXRMotionControllerManager.UpdateProfilesList().catch(() => {
                    WebXRMotionControllerManager.UseOnlineRepository = false;
                });
            }
            catch (e) {
                WebXRMotionControllerManager.UseOnlineRepository = false;
            }
        }
    }
    /**
     * Disposes a controller, then tells whoever waits for that disposal (see _onControllerDisposedObservable), even if an
     * observer of the disposal threw. The first error surfaces afterwards.
     * @param controller the controller to dispose
     */
    _disposeController(controller) {
        let failed = false;
        let firstError;
        try {
            controller.dispose();
        }
        catch (error) {
            failed = true;
            firstError = error;
        }
        if (this._controllerBeingRemoved === controller) {
            this._controllerBeingRemoved = null;
        }
        const disposed = this._onControllerDisposedObservable;
        if (disposed.hasObservers()) {
            for (const observer of disposed.observers.slice()) {
                try {
                    disposed.notifyObserver(observer, controller);
                }
                catch (error) {
                    if (!failed) {
                        failed = true;
                        firstError = error;
                    }
                }
            }
        }
        if (failed) {
            throw firstError;
        }
    }
    _removeAllControllers() {
        this._currentXRSession?.removeEventListener("inputsourceschange", this._onInputSourcesChange);
        this._currentXRSession = null;
        this._addAndRemoveControllers([], this.controllers.map((c) => {
            return c.inputSource;
        }));
    }
    _addAndRemoveControllers(addInputs, removeInputs) {
        // Add controllers if they don't already exist
        const sources = this.controllers.map((c) => {
            return c.inputSource;
        });
        for (const input of addInputs) {
            if (sources.indexOf(input) === -1) {
                const controller = new WebXRInputSource(this.xrSessionManager.scene, input, {
                    ...(this._options.controllerOptions || {}),
                    forceControllerProfile: this._options.forceInputProfile,
                    doNotLoadControllerMesh: this._options.doNotLoadControllerMeshes,
                    disableMotionControllerAnimation: this._options.disableControllerAnimation,
                });
                this.controllers.push(controller);
                this.onControllerAddedObservable.notifyObservers(controller);
            }
        }
        // Remove and dispose of controllers to be disposed
        const keepControllers = [];
        const removedControllers = [];
        for (const c of this.controllers) {
            if (removeInputs.indexOf(c.inputSource) === -1) {
                keepControllers.push(c);
            }
            else {
                removedControllers.push(c);
            }
        }
        this.controllers = keepControllers;
        // Every removed controller is reported and disposed, even if an observer of an earlier one throws: the controllers
        // are no longer listed, so nothing would dispose them later. The first error surfaces once they all are.
        let failed = false;
        let firstError;
        for (const c of removedControllers) {
            // Announced, so that a release this removal causes can wait for its end (see _controllerBeingRemoved).
            this._controllerBeingRemoved = this._controllerBeingRemoved || c;
            try {
                this.onControllerRemovedObservable.notifyObservers(c);
            }
            catch (error) {
                if (!failed) {
                    failed = true;
                    firstError = error;
                }
            }
            try {
                this._disposeController(c);
            }
            catch (error) {
                if (!failed) {
                    failed = true;
                    firstError = error;
                }
            }
        }
        if (failed) {
            throw firstError;
        }
    }
    /**
     * Disposes of the object
     */
    dispose() {
        this._currentXRSession?.removeEventListener("inputsourceschange", this._onInputSourcesChange);
        this._currentXRSession = null;
        // Every controller is disposed and every subscription removed even if an observer of an earlier controller's
        // disposal throws (e.g. an application observer of the canceled pointer up it delivers inside an XR frame). No
        // removal is reported. The first error surfaces once all is done.
        let failed = false;
        let firstError;
        for (const c of this.controllers) {
            try {
                this._disposeController(c);
            }
            catch (error) {
                if (!failed) {
                    failed = true;
                    firstError = error;
                }
            }
        }
        this.xrSessionManager.onXRFrameObservable.remove(this._frameObserver);
        this.xrSessionManager.onXRSessionInit.remove(this._sessionInitObserver);
        this.xrSessionManager.onXRSessionEnded.remove(this._sessionEndedObserver);
        this.xrSessionManager._onSessionCleanupObservable.remove(this._sessionCleanupObserver);
        this.onControllerAddedObservable.clear();
        this.onControllerRemovedObservable.clear();
        // clear the controller cache
        WebXRMotionControllerManager.ClearControllerCache();
        if (failed) {
            throw firstError;
        }
    }
}
