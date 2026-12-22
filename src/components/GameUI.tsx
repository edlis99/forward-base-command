import React, { useRef, useState, useCallback, useEffect } from 'react';
import { GameState, InputState, MissionDef, DeploymentContext } from '../game/types';
import {
  createInitialState, createInputState,
  spawnReinforcement, setStanceForSelected, holdPositionForSelected, togglePause,
  digInForSelected, setFormation, toggleDebugLayer, digTrenchLineForSelected,
  setTimeScale, disembarkSelected, loadOrUnloadSelected,
} from '../game/engine';
import { selectUnits, controllable } from '../game/selection';
import { takeCoverForSelected } from '../game/cover';
import Scene3D from '../scene3d/Scene3D';
import { forcePanelHeight } from './forceLayout';
import { toggleInspection } from '../scene3d/selectionCamera';
import { toggleMute } from '../scene3d/audioPreference';
import GameHUD from './GameHUD';
import MissionSelect from './MissionSelect';
import DeploymentScreen from './DeploymentScreen';
import MissionSummary from './MissionSummary';
import { applyCommand, CommandResult } from '../game/commands';
import { FactionId } from '../game/factions';
import { preloadFirstBattleVisuals } from '../scene3d/preloadVisuals';
import LoadingOverlay, { LoadStage } from './LoadingOverlay';

type Phase = 'briefing' | 'deployment' | 'combat';

/** Resolves once the screen has been painted, so a loading screen is seen before a long piece of work freezes the page. */
const nextPaint = () => new Promise<void>(resolve => {
  let done = false;
  const finish = () => { if (!done) { done = true; resolve(); } };
  requestAnimationFrame(() => requestAnimationFrame(finish));
  setTimeout(finish, 150); // a hidden tab does not paint
});

// The canvas has its own render loop and can finish a frame after the menu
// has opened. Each battle owns its refs until that canvas has fully detached.
interface Battle {
  id: number;
  gameStateRef: React.MutableRefObject<GameState>;
  inputRef: React.MutableRefObject<InputState>;
}

const GameUI: React.FC = () => {
  const nextBattleId = useRef(0);
  const [battle, setBattle] = useState<Battle | null>(null);
  const [phase, setPhase] = useState<Phase>('briefing');
  const [mission, setMission] = useState<MissionDef | null>(null);
  const [playerFaction, setPlayerFaction] = useState<FactionId>('aster');
  const [loadStage, setLoadStage] = useState<LoadStage | null>(null);
  const [, setHudVersion] = useState(0);

  const triggerHudUpdate = useCallback(() => setHudVersion(v => v + 1), []);

  const toggleFollow = useCallback(() => {
    if (!battle) return;
    const input = battle.inputRef.current;
    const hasSelection = battle.gameStateRef.current.units.some(u => u.selected && controllable(u));
    delete input.inspectionId;
    input.followSelection = !!hasSelection && !input.followSelection;
    if (input.followSelection) delete input.cameraFocus;
    triggerHudUpdate();
  }, [battle, triggerHudUpdate]);

  const inspect = useCallback(() => {
    if (!battle) return;
    toggleInspection(battle.inputRef.current, battle.gameStateRef.current.units);
    triggerHudUpdate();
  }, [battle, triggerHudUpdate]);

  // The first battle's files start arriving while the player reads the menu, so the deploy button waits only for the rest.
  useEffect(() => {
    const id = setTimeout(() => { void preloadFirstBattleVisuals(); }, 300);
    return () => clearTimeout(id);
  }, []);

  /** Builds the battlefield behind the loading screen, which the 3D scene lifts once it has drawn its first frames. */
  const startBattle = useCallback(async (m: MissionDef, ctx: DeploymentContext | undefined, faction: FactionId) => {
    setLoadStage('build');
    await nextPaint();
    try {
      // The defence exercise has a repeatable opening for comparing tactics and frame times.
      const state = createInitialState(m, ctx, { seed: m.id === 'defence' ? m.mapSeed : Math.floor(Math.random() * 0x7fffffff), playerFaction: faction });
      if (state.defence) state.paused = true;
      setBattle({
        id: ++nextBattleId.current,
        gameStateRef: { current: state },
        inputRef: { current: createInputState() },
      });
    } catch (error) {
      setLoadStage(null); // a failed build must not leave the player behind the loading screen
      throw error;
    }
    setPhase('combat');
  }, []);

  const openBriefing = useCallback(async (m: MissionDef, faction: FactionId) => {
    // Show a deliberate loading screen instead of rendering the old flat-colour
    // map and swapping in textures after combat has already started.
    setLoadStage('download');
    await preloadFirstBattleVisuals();
    setPlayerFaction(faction);
    setMission(m);
    if (m.id === 'raas' || m.id === 'defence') {
      await startBattle(m, undefined, faction);
      return;
    }
    setLoadStage(null);
    setPhase('deployment');
  }, [startBattle]);

  const beginCombat = useCallback((ctx: DeploymentContext) => {
    if (!mission) return;
    void startBattle(mission, ctx, playerFaction);
  }, [mission, playerFaction, startBattle]);

  /** The 3D scene has drawn its first frames: the loading screen goes. */
  const sceneReady = useCallback(() => setLoadStage(null), []);
  // Never trap the player behind it if the scene cannot report back.
  useEffect(() => {
    if (loadStage !== 'build' || phase !== 'combat') return;
    const id = setTimeout(() => setLoadStage(null), 60000);
    return () => clearTimeout(id);
  }, [loadStage, phase]);

  const exitMission = useCallback(() => {
    setLoadStage(null);
    setBattle(null);
    setMission(null);
    setPhase('briefing');
  }, []);

  useEffect(() => {
    if (phase !== 'combat') return;
    const id = setInterval(triggerHudUpdate, 200);
    return () => clearInterval(id);
  }, [phase, triggerHudUpdate]);

  useEffect(() => {
    if (phase !== 'combat' || !battle) return;
    const { gameStateRef, inputRef } = battle;
    const onDown = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const state = gameStateRef.current;
      if (state.gameOver || e.repeat) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'a') {
        e.preventDefault(); selectUnits(state, state.units.filter(controllable).map(u => u.id)); triggerHudUpdate(); return;
      }
      inputRef.current.keys.add(k);
      if (k === 'v' && !e.ctrlKey && !e.metaKey && !e.altKey) inspect();
      if (k === 'escape' && inputRef.current.inspectionId) { inspect(); return; }
      if (k === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) toggleFollow();
      if (k === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) toggleMute();
      if (k === 'c') { takeCoverForSelected(state); triggerHudUpdate(); }
      if (k === 'r' && state.raas) {
        // RAAS: a selected, stopped APC deploys a radio where it stands.
        const apc = state.units.find(u => u.alive && u.selected && u.team === 'player' && u.type === 'apc' && !u.insideOf);
        const result: CommandResult = apc ? applyCommand(state, 'player', { type: 'build_radio', unitId: apc.id }) : { ok: false, reason: 'select an APC first' };
        if (result.ok === false) state.eventLog.unshift({ message: `Radio: ${result.reason}`, time: state.time, type: 'info' });
        triggerHudUpdate();
      }
      if (k === 'b' && state.raas) {
        // RAAS: lay out a spawn point where the selected infantry stand (near your radio).
        const inf = state.units.filter(u => u.alive && u.selected && u.team === 'player' && u.type === 'infantry' && !u.insideOf);
        const result: CommandResult = inf.length
          ? applyCommand(state, 'player', { type: 'build_spawn', x: inf.reduce((n, u) => n + u.pos.x, 0) / inf.length, y: inf.reduce((n, u) => n + u.pos.y, 0) / inf.length })
          : { ok: false, reason: 'select infantry standing near your radio' };
        if (result.ok === false) state.eventLog.unshift({ message: `Spawn point: ${result.reason}`, time: state.time, type: 'info' });
        triggerHudUpdate();
      }
      if (k === ' ') { e.preventDefault(); togglePause(state); triggerHudUpdate(); }
      if (k === 'h') { holdPositionForSelected(state); triggerHudUpdate(); }
      if (k === 'u') { loadOrUnloadSelected(state); triggerHudUpdate(); }
      if (k === 'f') { setStanceForSelected(state, 'hold_fire'); triggerHudUpdate(); }
      if (k === 'x') { setStanceForSelected(state, 'tight'); triggerHudUpdate(); }
      if (k === 'g') { setStanceForSelected(state, 'defend'); triggerHudUpdate(); }
      if (k === 'y') { setStanceForSelected(state, 'aggressive'); triggerHudUpdate(); }
      if (k === 't') {
        if (e.shiftKey) digTrenchLineForSelected(state);
        else digInForSelected(state);
        triggerHudUpdate();
      }
      // Formations 4/5/6 to avoid conflict with time-scale 1/2/3/4
      if (k === '5') { setFormation(state, 'line'); triggerHudUpdate(); }
      if (k === '6') { setFormation(state, 'wedge'); triggerHudUpdate(); }
      if (k === '7') { setFormation(state, 'column'); triggerHudUpdate(); }
      if (k === '0') { setFormation(state, null); triggerHudUpdate(); }
      // Tactical time control
      if (k === '1') { setTimeScale(state, 0.25); triggerHudUpdate(); }
      if (k === '2') { setTimeScale(state, 0.5); triggerHudUpdate(); }
      if (k === '3') { setTimeScale(state, 1); triggerHudUpdate(); }
      if (k === '4') { setTimeScale(state, 2); triggerHudUpdate(); }
      if (k === 'f1') { e.preventDefault(); toggleDebugLayer(state, 'showCover'); triggerHudUpdate(); }
      if (k === 'f2') { e.preventDefault(); toggleDebugLayer(state, 'showConcealment'); triggerHudUpdate(); }
      if (k === 'f3') { e.preventDefault(); toggleDebugLayer(state, 'showTactical'); triggerHudUpdate(); }
      if (k === 'f4') { e.preventDefault(); toggleDebugLayer(state, 'showMovement'); triggerHudUpdate(); }
      if (k === 'escape') { selectUnits(state, []); triggerHudUpdate(); }
    };
    const onUp = (e: KeyboardEvent) => inputRef.current.keys.delete(e.key.toLowerCase());
    const onBlur = () => {
      inputRef.current = createInputState();
      const state = gameStateRef.current;
      state.selectionBox = null;
      state.previewSelected.clear();
      state.commandPreview = null;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onDown); window.removeEventListener('keyup', onUp); window.removeEventListener('blur', onBlur); };
  }, [phase, battle, triggerHudUpdate, toggleFollow, inspect]);

  if (phase === 'briefing' || !mission) {
    return (
      <div className="relative w-full h-screen overflow-hidden">
        <MissionSelect onStart={openBriefing} faction={playerFaction} onFactionChange={setPlayerFaction} />
        {loadStage && <LoadingOverlay stage={loadStage} />}
      </div>
    );
  }
  if (phase === 'deployment' || !battle) {
    return (
      <div className="relative w-full h-screen overflow-hidden">
        <DeploymentScreen mission={mission} onStart={beginCombat} onBack={() => setPhase('briefing')} />
        {loadStage && <LoadingOverlay stage={loadStage} />}
      </div>
    );
  }

  const { gameStateRef, inputRef } = battle;
  const state = gameStateRef.current;
  return (
    <div className="relative w-full h-screen overflow-hidden" style={{ background: '#0d1110', '--hud-bottom': `${forcePanelHeight(state)}px` } as React.CSSProperties}>
      <Scene3D
        key={battle.id}
        gameStateRef={gameStateRef}
        inputRef={inputRef}
        onChange={triggerHudUpdate}
        running={loadStage === null}
        onReady={sceneReady}
      />
      <GameHUD
        gameState={state}
        onChange={triggerHudUpdate}
        following={!!inputRef.current.followSelection}
        onFollow={toggleFollow}
        inspecting={!!inputRef.current.inspectionId}
        onInspect={inspect}
        onFocus={pos => { inputRef.current.cameraFocus = pos; }}
        onSpawn={type => { spawnReinforcement(type, state); triggerHudUpdate(); }}
        onStance={stance => { setStanceForSelected(state, stance); triggerHudUpdate(); }}
        onHold={() => { holdPositionForSelected(state); triggerHudUpdate(); }}
        onTogglePause={() => { togglePause(state); triggerHudUpdate(); }}
        onExit={exitMission}
        onDig={() => { digInForSelected(state); triggerHudUpdate(); }}
        onUnload={() => { disembarkSelected(state); triggerHudUpdate(); }}
        onFormation={(f) => { setFormation(state, f); triggerHudUpdate(); }}
        onToggleDebug={(l) => { toggleDebugLayer(state, l); triggerHudUpdate(); }}
        onSetTimeScale={(s) => { setTimeScale(state, s); triggerHudUpdate(); }}
      />
      {state.gameOver && (
        <MissionSummary
          gameState={state}
          onReturn={exitMission}
          onRetry={() => {
            if (mission.id === 'raas' || mission.id === 'defence') {
              void startBattle(mission, undefined, playerFaction);
              return;
            }
            setBattle(null);
            setPhase('deployment');
          }}
        />
      )}
      {loadStage && <LoadingOverlay stage={loadStage} />}
    </div>
  );
};

export default GameUI;
