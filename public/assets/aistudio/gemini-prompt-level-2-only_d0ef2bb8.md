# Gemini prompt — add Level 2 only (Sleigh Rush)

Add a new **Level 2** to the existing Sleigh Rush game. Level 1 is already built. Treat this as a focused feature addition, not a rebuild.

## Do not disturb the finished game
- Preserve Level 1 gameplay, its art, current obstacles, score/life systems, menus, title/opening screen, HUD layout, camera, controls, and existing player progress flow unless a small connection is required to unlock Level 2.
- Do not redesign or replace the existing start screen or Level 1 environment.
- Keep existing code and Netlify Server integration. Do not replace authoritative server-side run/score logic with client-only logic, Netlify Functions, or a different backend.
- Make Level 2 as a separate level/scene/module so it can be tested without breaking Level 1.
- Do not push, publish, or deploy.

## Use the five separate reference JPGs
Attach these images separately; each shows one visual reference:
- `level2-mountain-launch-ramp.jpg` — snowy ascent and launch-ramp shape.
- `level2-cloud-hazard.jpg` — cloud obstacle while flying.
- `level2-hanging-ice-hazard.jpg` — hanging icicle obstacle.
- `level2-floating-present.jpg` — airborne present collectible.
- `level2-aurora-finish-gate.jpg` — aurora-themed finish arch.

These JPGs have a solid magenta background. Use them only to understand the shape/material of each item. **Do not show the magenta background in the game, use any JPG as a billboard/texture, or combine the reference pictures into a scene.** Recreate or integrate each object as a suitable 3D game asset in the existing visual style.

## Level 2 concept: Aurora Sky Run
Create a short, polished level with two connected phases:

1. **Mountain ascent:** Santa's sleigh travels up a snowy mountain path. Reuse the existing sleigh/reindeer and game systems. Add the launch ramp near the summit; keep its approach clear and readable. Make the ascent brief and progressively faster, not a long slow climb.
2. **Flight:** at the crest, trigger a clear, smooth takeoff transition and a short control hint. Move into an airborne section above the clouds where Santa steers through hazards and collects floating presents.
3. **Finish:** fly through the aurora finish arch. Show a short arrival/landing transition and the existing results/level-complete flow. If the game already has level selection, integrate Level 2 there; otherwise unlock Level 2 after Level 1 and provide a clear Continue/Play Level 2 action without replacing the title screen.

## Controls and playability
- Preserve the familiar left/right steering controls.
- During flight, allow controlled altitude movement with Up/Down or W/S; mobile users need clear swipe/altitude controls that do not cover the action.
- Do not make existing Level 1 jump/duck controls confusing. Explain the flight controls in a brief, skippable hint at takeoff.
- Keep the flight path readable, with a safe route and enough reaction time before each hazard. Do not create unavoidable obstacle patterns.
- Present boxes in the sky are collectibles only, never obstacles. Arrange some in attractive arcs so players can choose a riskier route for more rewards.

## Level 2 obstacle behavior
- **Cloud bank:** avoid by steering around it or changing flight altitude; its silhouette must contrast with the sky.
- **Hanging icicles:** pass beneath or steer around them; make tips and danger area readable early.
- Use only these two new flight obstacle types initially. Do not add unrelated hazards or clutter. The launch ramp is part of the ascent path, and the aurora arch is the finish marker—not an obstacle.
- Keep collision hitboxes fair and smaller than any decorative glow/trail. On collision, use the existing life/damage feedback system consistently.

## Visual direction and performance
- Build a clear visual progression: snowy mountain and fir-covered slopes below, then a brighter high-altitude sky, soft clouds and aurora near the finish.
- Keep the road/ramp and sleigh easy to see. Avoid excessive fog, bloom, motion blur, or decorations that hide hazards or presents.
- Use the same coherent game art direction as the finished Level 1. Reuse geometry/materials and instance repeated objects where practical so the level remains performant on desktop and mobile.
- Animate any aurora/light effects subtly; do not use expensive dynamic lights everywhere.

## Integration and verification
- Route Level 2 run/session state, obstacle sequence, collectible scoring, lives and completion through the existing Netlify Server integration where applicable. Preserve server-side verification and never trust a final score sent by the browser.
- Test that Level 1 still starts and plays as before; completing Level 1 reaches/unlocks Level 2; the ascent-to-flight transition works; flight controls work on keyboard and mobile; presents collect correctly; cloud/icicle collisions are fair; and passing the aurora arch completes Level 2.
- Run the project’s existing build and tests. Report exactly which files changed, test results, and any remaining blockers. Stop for review; do not deploy or push.
