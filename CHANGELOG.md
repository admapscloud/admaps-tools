# Changelog

## 0.4.2
- Tokens are not seen through slanted walls: a token behind a slanted wall was visible (and could be targeted) because
  a corner of its square stuck out on the observer's side. Now the side its center is on decides. Tokens larger than one
  cell are as before. A checkbox in the module settings, on by default.
- File picker, search in subfolders: results no longer vanish. «sewers and cellars» finds «Sewers_and_Cellars_Vol_1»,
  words may go in any order. The search from the root of the user data covers every folder (it used to stop after 600)
  and shows matches while it is still going; the modules, systems and worlds folders are searched last.
- Updating right from the world: the world starts again only when Foundry has really finished unpacking the new version,
  and an install that failed is tried again.

## 0.4.1
- Regions and walls placed by a Mass Edit preset follow their own tile. A copy's «bound to a tile» setting kept the
  preset's tile id, so hiding a bridge did not give the wagon's wall back and did not switch the bridge's walls off.
  Now a region or wall bound to a tile it is not linked with in Mass Edit follows the one tile it is linked with —
  already placed bridges work too, nothing has to be redone.
- «Regions cut walls»: changing a cut wall by hand (its window, Mass Edit) no longer vanishes at the next update. The
  change is kept and comes into force once the region no longer covers the wall; a notice says so.
- Door leaves of a floor whose top is 0 or below (a ship's hold, a basement: walls −15…0) are no longer drawn over
  every deck and roof above them. They stand at the top of their floor whenever that is above the scene background,
  not only above 0. On v13 with Levels nothing changes — Levels places these leaves itself.
- Update right from the world: the update window now has an **Update** button. The world shuts down, the new version
  is installed and the world starts again (Foundry installs modules only while no world is open); then you log in again
  — about half a minute. Connected players are disconnected for it, the window says how many. The server's
  administrator password is asked only if the server has one. ADMaps Browser and ADMaps Pathfinder share the same
  window: one window and one restart for all of them. On The Forge modules are updated from its own panel. The window
  also says how to update by hand: the Update button in Setup, or the manifest URL — a click copies it («Copied»), for
  when Setup's Update button does not take.
- Scene variations on a flipped scene: switching a variation (right click → Variations) now works without Scene Flip →
  Reset first. The scene is un-flipped for the switch and flipped back the same way afterwards, so the new variation
  comes with the same flip — background, walls, regions and the rest mirrored together. On v14 too, including scenes
  flipped on v13 (their mirrored background moves into the scene level).
- Renamed map files: the ADMaps maps now write a version mark after «__» instead of «~» (Foundry 14 on Windows does not
  open files with «~» in the name). Scenes of the world that still name the old files switch to the new names by
  themselves, when the new file is there; a map with no renamed file is reported once, with the list in the console.
- Maps saved in Foundry 14 open in Foundry 13: import, «Import scenes from folder» and scene variations convert such
  data back to the v13 format (background, tiles, wall heights, Levels floors, tokens, regions, teleports). What v13 has
  no place for is not carried over and is named in a notice.
- Foundry VTT v14: the module can now be installed and enabled there — partial support, still being tested. On the
  first launch on v14 the GM sees a notice that the module was made for v13 and to check it before a live game, with
  «Don't show again».
- v14, maps made in Foundry 13: opening such a scene, the GM is offered to convert it — «Convert», «Convert all scenes
  of the world», «Not now», «Don't ask for this scene». The same from a scene's right-click menu: «Lay out in v14
  levels». A scene stays one level of core (switching core levels redraws the whole canvas); floors are decided by
  height for each viewer, the way Levels and Wall Height did in v13 — tiles and roofs, tokens, drawings, notes, sounds,
  door icons and walls (a wall blocks only within its height). Levels roofs and canopies become surfaces.
- v14, drawing maps: the wall window (and Mass Edit) gets «Wall height» (bottom / top), and the scene's levels follow the
  heights of walls, plateaus, stairs and water by themselves («Levels from heights (v14)», on by default). «Cliff along
  a plateau edge by itself (v14)» (off by default) gives a new wall along a plateau edge the cliff's height.
- v14: door leaves stand at the top of their floor; the wall chain by clicks works with the v14 wall palette.
- On v14 these tools are not available yet: tile control panel, props auto-position, scene export name, scene
  recording, active adventure, quick scene export, region from tile. Hidden there because core v14 does it itself:
  floor follows token, other floors' ghosts, Levels stairs and floor transit, wall filter by floor, walls at waypoint
  elevation, door leaf elevation under Levels, teleport step-back.
- Checked on v14: elevation regions (plateaus, stairs with their height gradient and labels), Alt+W, region textures,
  regions cutting walls, scene variations (the background goes into the scene's level), scene flip and rotation, scene
  background freeze, teleports (several destinations, relative links, paired teleport), tile scrolling, shared video,
  tile shadows, partial fade and the other tile fades with Better Roofs, the door tools, proportional tile size, the
  wall chain, token drop and z-order, file preview, Mass Edit mirroring, import scenes from folder.

## 0.4.0
- Scene variations: a variation that is only a picture or a video (no JSON of its own) now brings back the walls,
  regions and the rest of the original map, with its own background. Before, it changed only the background and kept
  whatever the previous variation had placed — switching from «Traps» to «Destruction» left the trap region on the
  scene. When the original's content is already on the scene, only the background changes, and doors keep their state.

## 0.3.9
- A new function for systems and modules, `globalThis.__admLevelsWalkStep(ax, ay, bx, by, z)`: the elevation a walking
  token ends up at after one step — the same rule the movement ruler uses (up the stairs onto a roof, off a floor down
  to the ground, into sunken water down to its surface). With it, a movement range highlight can count climbing the
  way the ruler does.

## 0.3.8
- Update notice: the window now reads «A new version of ADMaps Tools is available: X (current: Y).» in every language.

## 0.3.7
- Tile shadow and colour: a «Shadow and colour (ADMaps)» section in the tile config. A drop shadow cast by the tile's
  picture — offset, blur, direction — and a contact shadow along its outline; a mask for the part of the picture that
  casts it, and up to four edges that dissolve the picture into the map; «Shading» darkens the picture along a line
  (a house painted on the map shading a prop next to it); brightness, contrast, saturation and warmth of the picture.
  The direction can follow the scene's sun (a dial in the scene config's Lighting tab) or turn with the tile. A tile
  that does not move draws its shadow once and reuses it.
- Region texture: a new region type «Texture» fills the region with a picture whose edge dissolves into the map,
  smooth or ragged — trampled clearings, paths, mud. Scale, strength, rotation, tint and edge width; the pattern is
  tied to the scene, so neighbouring regions join seamlessly; holes are respected. The region's own hatching is hidden
  so the picture shows as it will look. A texture region does not change elevation.
- Proportional tile size: a chain button between Width and Height in the tile config — pressed, changing one size
  changes the other in the same proportion.
- Tile scroll: a more compact section — on/off and «Pattern» in its header; «Motion» is a play/pause button next to
  the speed; the edge is one list (none, straight, torn, brush) with its width.
- Import scenes from folder: moved from the Scenes list header to a scene's right-click menu, right after
  «Import Data».

## 0.3.6
- Stairs: a smooth height gradient under the arrow and the height labels, from the colour of the foot to the colour of
  the top — grey at the ground, green at 15 ft, yellow at 30, orange at 60, red at 120, blues below the ground. Every
  separate stairs of a region gets its own; holes stay unpainted; the region's hatching is dimmed under it.
- Plateaus with a hole: a token in the hole is no longer lifted to the plateau's height. A 15 ft plateau standing in the
  hole of a 30 ft one now puts the token at 15 — when dropped, dragged or routed by the pathfinder.
- Wall chain by clicks: the right click acts on release. Drag with the right button to pan the camera while drawing —
  the chain stays open; a plain right click still closes it.
- Wall chain by clicks: the «+ Region» button is removed.

## 0.3.5
- New languages: Chinese (Simplified), French, German, Italian, Japanese, Korean, Polish, Portuguese (Brazil), Russian,
  Spanish, Ukrainian.
- Regions cut walls: a region that is switched off cuts nothing — its «Disable region» box, or a bound tile that is
  hidden. Hide the bridge and the wagon's wall is back. «Disable region» and «Tile binding» now also show for a
  wall-cutting region without a type.
- Tile scroll: a «Motion» checkbox. Untick it to freeze the background where it is; tick it again and it moves on from
  the same spot, without a jump.

## 0.3.4
- Regions cut walls: a «Cut walls» checkbox in the region config. A wall whose middle lies in such a region, whose
  height falls in its elevation range and which is not linked to it by Mass Edit is switched off entirely — as if it
  were not there — while the region covers it, and comes back as it was when the region is moved or deleted. Made for
  bridges between wagons: regions at the bridge's ends, linked to the bridge, open the wagons' walls where it meets them.

## 0.3.3
- Shared video for identical tiles: video tiles with the same file draw one shared video instead of a copy each, so
  the file is decoded once for all of them — webm with transparency is decoded on the CPU, and the load used to grow
  with every copy. The copies play in sync; pause, seek and volume of one act on all of them. Not shared: files also
  used by tokens, and tiles with pauses between showings or a clip pool. On by default; toggling it takes a reload.

## 0.3.2
- Partial tile fade: a wall whose top is below the token's eyes now counts as an opening. A token above it — say, on a
  bridge that enters a tower over the gate — sees into the room under the roof.
- Tokens standing on a faded tile now fade out on tiles with plain «Fade» too (a bridge, a balcony): hovered from
  below, the tile no longer leaves them hanging in the air. Same setting as for partial fade, renamed «Fade: hide
  tokens on a faded roof».

## 0.3.1
- Update notice: when a newer ADMaps Tools release is out, the GM gets a window with both versions and how to update.
  «Don't show again» hides it until the next release; the tool can be turned off in the module settings.

## 0.3.0
- The author link now points to [admaps.cloud](https://admaps.cloud/).

## 0.2.9
- First public release.
- Worlds on other game systems: Alt+W no longer throws an error on scenes with regions, and three floor tools no longer
  log a 404 in the console.

## 0.2.8
- A token dropped while a Levels floor is selected falls to the floor below when that floor has nothing at the drop
  point; bare ground counts as a floor at 0.
- Partial tile fade: a token that walks in to stop under a roof fades it at once; a token passing under the roof or
  brushing its edge no longer blacks it out.

## 0.2.7
- Import scenes from folder: scenes are created inactive. In a world without an active scene the first imported scene
  used to come out black.

## 0.2.6
- Scene variations: switching with the Levels floor panel open no longer rewrites elevations, teleports keep working
  after a switch, and the selected floor is restored after the redraw.
- Quick keyboard movement on stairs no longer drops a token through the floor.

## 0.2.5
- A token dropped while a Levels floor is selected lands on that floor at the drop point, and the floor panel switches
  to the token's floor.

## 0.2.4
- Faster floor lookups for elevation regions.
- Partial tile fade tool.
