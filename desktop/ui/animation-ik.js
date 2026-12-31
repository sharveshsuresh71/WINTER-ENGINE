// Animation / IK authoring panel for the WINTER Engine editor.
// Connects to the PlaySession backend for real-time animation state and IK solving.

const $ = (id) => document.getElementById(id);
const errText = (e) => (typeof e === "string" ? e : e?.message ?? String(e));

// State
let animIK = {
  panel: null,
  connected: false,
  selectedEntity: null,
  session: null,
};

function showAnimationIK() {
  const panel = $("animationIK");
  const aiPanel = $("aiAssistant");
  const dbgPanel = $("debugger");
  if (panel) panel.style.display = "flex";
  if (aiPanel) aiPanel.style.display = "none";
  if (dbgPanel) dbgPanel.style.display = "none";
  if (!animIK.connected) connectAnimationIK();
}

function hideAnimationIK() {
  const panel = $("animationIK");
  if (panel) panel.style.display = "none";
}

function connectAnimationIK() {
  if (animIK.connected) return;
  animIK.connected = true;
  log("Animation/IK panel connected", "info");
  refreshEntityList();
}

function refreshEntityList() {
  const select = $("animIKEntity");
  if (!select) return;
  
  // Get animated entities from the current scene
  const entities = (typeof state !== "undefined" && state?.scene?.entities) || [];
  const animatedEntities = entities.filter(e => e.animation || (e.ik && e.ik.enabled));
  
  const currentValue = select.value;
  select.innerHTML = '<option value="">-- select animated entity --</option>';
  
  for (const e of animatedEntities) {
    const opt = document.createElement("option");
    opt.value = e.id;
    opt.textContent = `${e.name} (${e.id})`;
    select.appendChild(opt);
  }
  
  // Restore selection if still valid
  if (currentValue && animatedEntities.some(e => e.id === currentValue)) {
    select.value = currentValue;
  }
  
  // Trigger change to update panels
  if (select.value) {
    onEntitySelected(select.value);
  } else {
    clearPanels();
  }
}

function onEntitySelected(entityId) {
  animIK.selectedEntity = entityId;
  updateStateMachinePanel(entityId);
  updateIKPanel(entityId);
  updateParametersPanel(entityId);
  updateIKTargetsPanel(entityId);
}

function clearPanels() {
  animIK.selectedEntity = null;
  const stateMachineDiv = $("animIKStateMachine");
  const ikSolverDiv = $("animIKSolver");
  const paramsDiv = $("animIKParameters");
  const targetsDiv = $("animIKTargets");
  
  if (stateMachineDiv) stateMachineDiv.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Select an entity with animation component</div>';
  if (ikSolverDiv) ikSolverDiv.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Select an entity with IK component</div>';
  if (paramsDiv) paramsDiv.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No parameters</div>';
  if (targetsDiv) targetsDiv.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No IK spec on selected entity</div>';
}

function updateStateMachinePanel(entityId) {
  const container = $("animIKStateMachine");
  if (!container) return;
  
  if (typeof isPlaying !== "function" || !isPlaying() || !play?.session) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Enter Play mode to see live animation state</div>';
    return;
  }
  
  const session = play.session;
  const machine = session.animationMachinesReadonly?.()?.get(entityId);
  const animState = session.animationState?.(entityId);
  
  if (!machine && !animState) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No animation state machine on this entity</div>';
    return;
  }
  
  let html = '';
  if (animState) {
    html += `<div style="margin-bottom:8px;padding:4px;background:#181c23;border-radius:4px;">`;
    html += `<strong>Current State:</strong> ${animState.state}<br>`;
    html += `<strong>Phase:</strong> ${(animState.phase * 100).toFixed(1)}%<br>`;
    html += `<strong>Transition:</strong> ${(animState.transitionProgress * 100).toFixed(1)}%`;
    html += `</div>`;
  }
  
  if (machine) {
    // Get all states from the machine
    const machineStates = machine.getStates?.() || [];
    html += `<div style="margin-top:8px;"><strong>States:</strong></div>`;
    for (const s of machineStates) {
      const active = animState?.state === s.name;
      html += `<div style="padding:4px;margin:2px 0;background:${active ? 'var(--accent)' : '#181c23'};border-radius:4px;color:${active ? 'white' : 'inherit'};">${s.name}${s.loop ? ' 🔁' : ''} (speed: ${s.speed || 1})</div>`;
    }
  }
  
  container.innerHTML = html || '<div style="color:var(--muted);font-size:11px;padding:8px;">No state data</div>';
}

function updateIKPanel(entityId) {
  const container = $("animIKSolver");
  if (!container) return;
  
  if (typeof isPlaying !== "function" || !isPlaying() || !play?.session) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Enter Play mode to see live IK solver</div>';
    return;
  }
  
  const session = play.session;
  const solution = session.ikSolution?.(entityId);
  const spec = session.ikSpecs?.get?.(entityId);
  
  if (!solution && !spec) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No IK spec on this entity</div>';
    return;
  }
  
  let html = '';
  if (spec) {
    html += `<div style="margin-bottom:8px;padding:4px;background:#181c23;border-radius:4px;">`;
    html += `<strong>IK Spec:</strong><br>`;
    html += `Upper Joint: ${spec.upperJointIndex}<br>`;
    html += `Lower Joint: ${spec.lowerJointIndex}<br>`;
    html += `End Joint: ${spec.endJointIndex}<br>`;
    html += `Effector Target: [${spec.effectorTarget?.join(', ') || 'N/A'}]<br>`;
    html += `Pole Target: [${spec.poleTarget?.join(', ') || 'N/A'}]`;
    html += `</div>`;
  }
  
  if (solution) {
    html += `<div style="margin-top:8px;padding:4px;background:${solution.reachable ? '#1a3a1a' : '#3a1a1a'};border-radius:4px;color:${solution.reachable ? '#8f8' : '#f88'};">`;
    html += `<strong>Solver Result:</strong> ${solution.reachable ? 'REACHABLE' : 'UNREACHABLE'}<br>`;
    html += `Mid Joint: [${solution.mid?.map(v => v.toFixed(3)).join(', ') || 'N/A'}]<br>`;
    html += `End Joint: [${solution.end?.map(v => v.toFixed(3)).join(', ') || 'N/A'}]`;
    html += `</div>`;
  }
  
  container.innerHTML = html || '<div style="color:var(--muted);font-size:11px;padding:8px;">No IK data</div>';
}

function updateParametersPanel(entityId) {
  const container = $("animIKParameters");
  if (!container) return;
  
  if (typeof isPlaying !== "function" || !isPlaying() || !play?.session) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Enter Play mode to see parameters</div>';
    return;
  }
  
  const session = play.session;
  const machine = session.animationMachinesReadonly?.()?.get(entityId);
  
  if (!machine) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No animation state machine</div>';
    return;
  }
  
  // Get parameters from the machine
  const params = machine.getParameters?.() || {};
  
  if (!Object.keys(params).length) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No parameters</div>';
    return;
  }
  
  let html = '<div style="display:flex;flex-direction:column;gap:4px;">';
  for (const [name, value] of Object.entries(params)) {
    const displayValue = typeof value === 'boolean' ? (value ? 'true' : 'false') : 
                         typeof value === 'number' ? value.toFixed(3) : String(value);
    html += `<div style="display:flex;gap:8px;align-items:center;padding:4px;background:#181c23;border-radius:4px;">`;
    html += `<span style="font-family:monospace;font-size:11px;min-width:100px;">${name}:</span>`;
    html += `<span style="color:var(--accent);font-family:monospace;font-size:11px;">${displayValue}</span>`;
    html += `</div>`;
  }
  html += '</div>';
  
  container.innerHTML = html;
}

function updateIKTargetsPanel(entityId) {
  const container = $("animIKTargets");
  if (!container) return;
  
  if (typeof isPlaying !== "function" || !isPlaying() || !play?.session) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">Enter Play mode to edit IK targets</div>';
    return;
  }
  
  const session = play.session;
  const spec = session.ikSpecs?.get?.(entityId);
  
  if (!spec) {
    container.innerHTML = '<div style="color:var(--muted);font-size:11px;padding:8px;">No IK spec on this entity</div>';
    return;
  }
  
  // Update input fields with current values
  const effectorX = $("animIKEffectorX");
  const effectorY = $("animIKEffectorY");
  const effectorZ = $("animIKEffectorZ");
  const poleX = $("animIKPoleX");
  const poleY = $("animIKPoleY");
  const poleZ = $("animIKPoleZ");
  
  if (effectorX && spec.effectorTarget) effectorX.value = spec.effectorTarget[0] ?? '';
  if (effectorY && spec.effectorTarget) effectorY.value = spec.effectorTarget[1] ?? '';
  if (effectorZ && spec.effectorTarget) effectorZ.value = spec.effectorTarget[2] ?? '';
  if (poleX && spec.poleTarget) poleX.value = spec.poleTarget[0] ?? '';
  if (poleY && spec.poleTarget) poleY.value = spec.poleTarget[1] ?? '';
  if (poleZ && spec.poleTarget) poleZ.value = spec.poleTarget[2] ?? '';
  
  // Show solver result
  const solution = session.ikSolution?.(entityId);
  let html = '';
  if (solution) {
    html += `<div style="margin-bottom:8px;padding:4px;background:${solution.reachable ? '#1a3a1a' : '#3a1a1a'};border-radius:4px;color:${solution.reachable ? '#8f8' : '#f88'};font-size:11px;">`;
    html += `<strong>Current Solution:</strong> ${solution.reachable ? 'REACHABLE' : 'UNREACHABLE'}<br>`;
    html += `Mid: [${solution.mid?.map(v => v.toFixed(3)).join(', ') || 'N/A'}]<br>`;
    html += `End: [${solution.end?.map(v => v.toFixed(3)).join(', ') || 'N/A'}]`;
    html += `</div>`;
  }
  
  // Find the entity's root/mid/end world positions for the solver
  const entity = (typeof state !== "undefined" && state?.scene?.entities?.find(e => e.id === entityId));
  if (entity) {
    const rootPos = play?.session?.overrides?.get(entityId)?.position || entity.position;
    html += `<div style="font-size:11px;color:var(--muted);margin-top:8px;">`;
    html += `<strong>Entity Root Pos:</strong> [${rootPos?.map(v => v.toFixed(3)).join(', ') || 'N/A'}]`;
    html += `</div>`;
  }
  
  container.innerHTML = html || '<div style="color:var(--muted);font-size:11px;padding:8px;">No IK data</div>';
}

function applyIKTargets() {
  if (!animIK.selectedEntity || typeof isPlaying !== "function" || !isPlaying() || !play?.session) return;
  
  const effectorX = parseFloat($("animIKEffectorX")?.value || '0');
  const effectorY = parseFloat($("animIKEffectorY")?.value || '0');
  const effectorZ = parseFloat($("animIKEffectorZ")?.value || '0');
  const poleX = parseFloat($("animIKPoleX")?.value || '0');
  const poleY = parseFloat($("animIKPoleY")?.value || '0');
  const poleZ = parseFloat($("animIKPoleZ")?.value || '0');
  
  const effectorTarget = [effectorX, effectorY, effectorZ];
  const poleTarget = [poleX, poleY, poleZ];
  
  // Update the IK spec on the session
  const session = play.session;
  const spec = session.ikSpecs?.get?.(animIK.selectedEntity);
  if (spec) {
    spec.effectorTarget = effectorTarget;
    spec.poleTarget = poleTarget;
    
    // Trigger a re-solve
    const entity = (typeof state !== "undefined" && state?.scene?.entities?.find(e => e.id === animIK.selectedEntity));
    if (entity) {
      const rootPos = session.overrides?.get(entity.id)?.position || entity.position;
      // For a proper IK solve, we'd need the mid/end joint world positions
      // This is a simplified version - the actual solve happens in step()
      log(`IK targets updated for ${entity.name}`, "info");
    }
  }
  
  updateIKTargetsPanel(animIK.selectedEntity);
  updateIKPanel(animIK.selectedEntity);
}

function initAnimationIK() {
  // Event handlers
  $("btnCloseAnimIK")?.addEventListener("click", hideAnimationIK);
  $("btnRefreshAnimIK")?.addEventListener("click", refreshEntityList);
  $("animIKEntity")?.addEventListener("change", (e) => {
    if (e.target.value) onEntitySelected(e.target.value);
    else clearPanels();
  });
  $("btnApplyIK")?.addEventListener("click", applyIKTargets);
  
  // Enter key on inputs
  for (const id of ["animIKEffectorX", "animIKEffectorY", "animIKEffectorZ", "animIKPoleX", "animIKPoleY", "animIKPoleZ"]) {
    $(id)?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") applyIKTargets();
    });
  }
}

// Export for module usage
export { showAnimationIK, hideAnimationIK, initAnimationIK, refreshEntityList };