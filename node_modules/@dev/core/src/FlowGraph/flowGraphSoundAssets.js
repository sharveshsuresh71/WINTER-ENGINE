/**
 * Gets the sound asset name referenced by a sound reference.
 * @param reference the sound reference
 * @returns the referenced sound asset name, or null if the reference is not a name or serialized name reference
 */
export function GetFlowGraphSoundAssetName(reference) {
    if (!reference) {
        return null;
    }
    if (typeof reference === "string") {
        return reference;
    }
    if (typeof reference.play === "function") {
        return null;
    }
    const name = reference.name;
    return typeof name === "string" ? name : null;
}
/**
 * Resolves a sound reference to an Audio V2 sound.
 * Strings and serialized references are resolved by name against the sound assets declared on the context's coordinator.
 * @param context the flow graph context used to reach the coordinator
 * @param reference the sound reference to resolve
 * @returns the resolved sound, or null if it cannot be resolved
 */
export function ResolveFlowGraphSound(context, reference) {
    if (reference && typeof reference.play === "function") {
        return reference;
    }
    const name = GetFlowGraphSoundAssetName(reference);
    return name !== null ? context.configuration.coordinator.getSoundAsset(name) : null;
}
