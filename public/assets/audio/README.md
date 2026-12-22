# Combat Zone audio

Both MP3 files ship with the game. The browser decodes them locally. Audio
playback never needs a connection to a sample host or speech service.

## Field recordings

The rifle, reload, casing, autocannon, tank and detonation cues use microphone
recordings. The AR-15 and AK-47 serve as audio stand-ins for the two in-game
rifles. The camera blends the close and mid-distance microphones. Stereo
reflections, terrain damping and distance filtering are applied during play.
The APC and helicopter share the 25 mm sample set. A ricochet is an effect
only, independent of the combat damage calculation.

To rebuild, put the following source files in a single directory and run
`python3 scripts/field-recordings.py DIRECTORY` with FFmpeg, NumPy and SciPy.
This writes field-recordings.mp3 and the offsets in src/scene3d/fieldTakes.ts.
Each sample is trimmed, filtered and level-matched. The AK uses the last
round from each of two recorded bursts for its close takes.

* [The Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library)
  by Ben Jaszczak, Brian Nelson, Kevin Heras and Matthew Nanney, CC0 1.0.
  [Source WAVs and track sheets](https://github.com/buddingmonkey/FreeFirearmsSFXLibrary/tree/beb2f4041f3d6740fa0aeaf0e71159bd65a78c1b)
  under Prepared SFX and Master Tracks. AR-15 uses D_32P.wav, D_24P.wav,
  D_4.wav, D_5.wav and D_15.wav. AK-47 uses C_29P.wav, C_31P.wav,
  C_10.wav, C_11.wav and C_14.wav.
* [Tank training range](https://freesound.org/s/189344/),
  [autocannon A](https://freesound.org/s/854184/),
  [autocannon B](https://freesound.org/s/854185/) and
  [demolition](https://freesound.org/s/162261/) by qubodup, CC0 1.0,
  sourced from public-domain US government recordings.
  [Reference audio directory](https://github.com/vauseware/field-glass/tree/1e69af10c9cff8c8939cf8f8bf89e074e41dcd9a/tools/sound-audition)
  contains refs6/DE6-4-freesound189344.mp3 and refs7/W14-2-freesound854184.mp3,
  W14-3-freesound854185.mp3 and X2-9-freesound162261.mp3.
* [Cape Hatteras National Seashore, October 2020](https://commons.wikimedia.org/wiki/File:UXO_Detonation_Video_10-23-2020.webm),
  public domain, second explosion take from refs7/X2-1-commonsuxo-detonation-video-10-23-2020.mp3.
* [Brass on concrete](https://freesound.org/people/GrayJoy/sounds/210102/)
  by GrayJoy, CC0 1.0. Four isolated
  [source excerpts](https://github.com/edison16a/standoff/tree/16f2c233de16b72786d54df01c23a213f18c27e0/public/games/zombie-survival/sfx)
  named brass-1.mp3 through brass-4.mp3.

## Radio and effects

English acknowledgements in command-net.mp3 are synthesized with the Flite
rms, awb and slt voices. Run `python3 scripts/command-voices.py` using FFmpeg
with Flite to recreate them and their timing table. The Radio voices button
controls speech separately. The UI tones, footsteps, engine, wind, ramps,
bullet flybys, ricochets and impact foley are procedural.
