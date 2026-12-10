import { describe, expect, it } from "vitest";
import { buildAudioEditArgs, buildAudioOnlyRenderArgs, buildLoudnessAnalysisArgs, buildRenderArgs } from "@/lib/ffmpeg/plan";
import { DEFAULT_VIDEO_PROPERTIES } from "@transcriptcut/shared/types/video-properties";

const baseArgs = {
  inputPath: "/data/in.mp4",
  outputPath: "/data/out.mp4",
  playableRanges: [{ start: 0, end: 10 }],
  filterId: "none",
  frameRate: "30000/1001",
};

describe("buildRenderArgs: validation", () => {
  it("rejects a frame rate that isn't a plain number or ratio", () => {
    expect(() => buildRenderArgs({ ...baseArgs, frameRate: "30,drawtext=x" })).toThrow(/Invalid frame rate/);
  });

  it("throws when the entire video has been cut (no playable ranges)", () => {
    expect(() => buildRenderArgs({ ...baseArgs, playableRanges: [] })).toThrow(/entire video has been cut/);
  });

  it.each([
    { start: -1, end: 5 },
    { start: 5, end: 5 },
    { start: 5, end: 4 },
    { start: NaN, end: 5 },
    { start: 0, end: Infinity },
  ])("throws for an invalid range %o", (range) => {
    expect(() => buildRenderArgs({ ...baseArgs, playableRanges: [range] })).toThrow(/Invalid playable range/);
  });

  it("throws when a logo is requested without known video dimensions", () => {
    expect(() =>
      buildRenderArgs({ ...baseArgs, logoPath: "/data/logo.png", logoPosition: "bottom-right" })
    ).toThrow(/dimensions are unknown/);
  });
});

describe("buildRenderArgs: basic structure", () => {
  it("builds -i/-filter_complex/-map/output for a single playable range", () => {
    const argv = buildRenderArgs(baseArgs);
    expect(argv[0]).toBe("-y");
    expect(argv).toEqual(
      expect.arrayContaining(["-i", "/data/in.mp4", "-filter_complex", expect.any(String), "-map", "[outv]", "-map", "[outa]"])
    );
    expect(argv[argv.length - 1]).toBe("/data/out.mp4");
    expect(argv).toEqual(expect.arrayContaining(["-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart"]));
  });

  it("trims a single range and maps it straight to [outv]/[outa]", () => {
    const argv = buildRenderArgs(baseArgs);
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("[0:v]trim=start=0.000:end=10.000,setpts=PTS-STARTPTS,fps=30000/1001[v0]");
    expect(filterComplex).toContain("[0:a]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS[a0]");
    expect(filterComplex).toContain("[v0]null[outv]");
    expect(filterComplex).toContain("[a0]anull[outa]");
  });

  it("picks every range of a cut-only edit out in one video chain, closing each gap", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      playableRanges: [
        { start: 0, end: 3 },
        { start: 5, end: 8 },
      ],
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    // The first range stops 0.03s early (the join's overlap, as the audio
    // crossfade takes it), and everything from 5s on moves back by the
    // 2.03s gap -- so the second range starts at 2.97s, where xfade put it.
    expect(filterComplex).toContain(
      "[0:v]trim=start=0.000:end=8.000" +
        ",select='(gte(t,0.000)*lt(t,3.000)+gte(t,5.000)*lt(t,8.000))'" +
        ",setpts='(T-0.000-(gte(T,5.000)*2.000))/TB',fps=30000/1001[v0]"
    );
    expect(filterComplex).toContain("[v0]null[outv]");
    expect(filterComplex).not.toContain("xfade");
    // Audio splices the same run with concat, declicking the join: the first
    // range stops where the video's does, fading out over half the overlap.
    expect(filterComplex).toContain("[0:a]atrim=start=0.000:end=3.000,asetpts=PTS-STARTPTS,afade=t=out:st=2.985:d=0.015[a0]");
    expect(filterComplex).toContain("[0:a]atrim=start=5.000:end=8.000,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.015[a1]");
    expect(filterComplex).toContain("[a0][a1]concat=n=2:v=0:a=1[ar0];[ar0]anull[outa]");
    expect(filterComplex).not.toContain("acrossfade");
  });

  it("keeps one video chain however many cuts there are, grouping the expressions so ffmpeg can parse them", () => {
    const playableRanges = Array.from({ length: 200 }, (_, i) => ({ start: i, end: i + 0.5 }));
    const argv = buildRenderArgs({ ...baseArgs, playableRanges });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex.match(/\[0:v\]/g)).toHaveLength(1);
    const select = /select='([^']*)'/.exec(filterComplex)![1];
    // ffmpeg's parser refuses a flat sum of ~100 terms; balanced, the
    // nesting is only as deep as log2 of the count.
    let depth = 0;
    let deepest = 0;
    for (const c of select) {
      if (c === "(") deepest = Math.max(deepest, ++depth);
      if (c === ")") depth--;
    }
    expect(deepest).toBeLessThan(12);
    expect(select.match(/gte\(t,/g)).toHaveLength(200);
  });

  it("splices every cut of a run in one concat, and shifts each later range by every gap before it", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      playableRanges: [
        { start: 0, end: 3 },
        { start: 5, end: 8 },
        { start: 10, end: 13 },
      ],
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("select='((gte(t,0.000)*lt(t,3.000)+gte(t,5.000)*lt(t,8.000))+gte(t,10.000)*lt(t,13.000))'");
    // 10s lands at 10-2-2 = 6s: joins don't shorten the program.
    expect(filterComplex).toContain("setpts='(T-0.000-((gte(T,5.000)*2.000+gte(T,10.000)*2.000)))/TB'");
    expect(filterComplex).toContain("[a0][a1][a2]concat=n=3:v=0:a=1[ar0]");
    // The middle range is declicked at both ends.
    expect(filterComplex).toContain("atrim=start=5.000:end=8.000,asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.015,afade=t=out:st=2.985:d=0.015[a1]");
  });

  it("clamps the join's overlap well below the default when a segment is very short", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      playableRanges: [
        { start: 0, end: 0.02 },
        { start: 1, end: 6 },
      ],
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    // First segment is 0.02s -- half of it (0.01) is below the 0.03s
    // default, so the overlap shrinks to 0.01 instead of overrunning it,
    // and the segment reads that 0.01 on past its end.
    expect(filterComplex).toContain("gte(t,0.000)*lt(t,0.020)");
    // Spliced, it stops at its own end, fading out over half that overlap.
    expect(filterComplex).toContain("[0:a]atrim=start=0.000:end=0.020,asetpts=PTS-STARTPTS,afade=t=out:st=0.015:d=0.005[a0]");
    expect(filterComplex).toContain("afade=t=in:st=0:d=0.005[a1]");
  });

  it("does not add a second -i or overlay when no logo is set", () => {
    const argv = buildRenderArgs(baseArgs);
    expect(argv.filter((a) => a === "-i")).toHaveLength(1);
    expect(argv.join(" ")).not.toContain("overlay=");
  });
});

describe("buildRenderArgs: color filter", () => {
  it("applies the preset filter alone when no manual properties are set", () => {
    const argv = buildRenderArgs({ ...baseArgs, filterId: "contrast" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toMatch(/\[outv\]eq=saturation=1\.1,lut=r=.*\[filtered\]/);
    expect(argv).toContain("[filtered]");
  });

  it("combines preset and manual properties with a comma, and maps to [filtered]", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      filterId: "none",
      properties: { ...DEFAULT_VIDEO_PROPERTIES, saturation: 20 },
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("[outv]eq=saturation=1.200:contrast=1.000[filtered]");
    expect(argv).toContain("[filtered]");
  });

  it("skips the color-filter step entirely when nothing is active (stays mapped to [outv])", () => {
    const argv = buildRenderArgs({ ...baseArgs, filterId: "none", properties: DEFAULT_VIDEO_PROPERTIES });
    expect(argv).toContain("[outv]");
    expect(argv.join(" ")).not.toContain("[filtered]");
  });
});

describe("buildRenderArgs: captions", () => {
  it("adds a subtitles filter step with the escaped file path", () => {
    const argv = buildRenderArgs({ ...baseArgs, captionsPath: "/data/subs.ass" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("subtitles=filename='/data/subs.ass'[captioned]");
    expect(argv).toContain("[captioned]");
  });

  it("points libass at the bundled fonts when given a fonts directory", () => {
    const argv = buildRenderArgs({ ...baseArgs, captionsPath: "/data/subs.ass", fontsDir: "/app/assets/fonts" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("subtitles=filename='/data/subs.ass':fontsdir='/app/assets/fonts'[captioned]");
  });

  it("escapes a Windows-style path (colon, backslashes) for the subtitles filename", () => {
    const argv = buildRenderArgs({ ...baseArgs, captionsPath: "C:\\data\\subs.ass" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("filename='C\\:/data/subs.ass'");
  });
});

describe("buildRenderArgs: logo overlay", () => {
  const logoArgs = {
    ...baseArgs,
    logoPath: "/data/logo.png",
    logoPosition: "bottom-right" as const,
    logoPaddingX: 3,
    logoPaddingY: 4,
    logoOpacity: 51,
    videoWidth: 1920,
    videoHeight: 1080,
  };

  it("adds the logo as a second -i input", () => {
    const argv = buildRenderArgs(logoArgs);
    const iIndices = argv.reduce<number[]>((acc, a, i) => (a === "-i" ? [...acc, i] : acc), []);
    expect(iIndices).toHaveLength(2);
    expect(argv[iIndices[1] + 1]).toBe("/data/logo.png");
  });

  it("scales the logo to LOGO_MAX_WIDTH/HEIGHT_FRACTION of the real probed video size", () => {
    const argv = buildRenderArgs(logoArgs);
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    // 1920 * 0.25 = 480, 1080 * 0.15 = 162 (LOGO_MAX_WIDTH/HEIGHT_FRACTION).
    expect(filterComplex).toContain("min(1,min(480/iw,162/ih))");
  });

  it("premultiplies alpha by the opacity fraction instead of using a native overlay opacity option", () => {
    const argv = buildRenderArgs(logoArgs);
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("colorchannelmixer=aa=0.510");
  });

  it("positions bottom-right using frame-relative W/H expressions", () => {
    const argv = buildRenderArgs(logoArgs);
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("overlay=x=(W-w-W*0.0300):y=(H-h-H*0.0400)");
  });

  it("maps the final output to [logoed], overlaid after color grading and captions", () => {
    const argv = buildRenderArgs({
      ...logoArgs,
      filterId: "contrast",
      captionsPath: "/data/subs.ass",
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(argv).toContain("[logoed]");
    expect(filterComplex).toMatch(/\[captioned\]\[logosrc\]overlay=.*\[logoed\]/);
  });
});

describe("buildRenderArgs: audio cleanup", () => {
  it("maps the edited audio straight through when no audio filter is set", () => {
    const argv = buildRenderArgs(baseArgs);
    expect(argv[argv.indexOf("[outv]") + 2]).toBe("[outa]");
    expect(argv.join(" ")).not.toContain("[cleana]");
  });

  it("applies the audio filter after the cuts and maps the cleaned stream", () => {
    const argv = buildRenderArgs({ ...baseArgs, audioFilter: "highpass=f=80" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).toContain("[outa]highpass=f=80[cleana]");
    expect(argv).toEqual(expect.arrayContaining(["-map", "[cleana]"]));
    expect(argv).not.toContain("[outa]");
  });
});

describe("buildLoudnessAnalysisArgs", () => {
  it("measures the edited audio only, with the same joins as the export, writing nothing", () => {
    const playableRanges = [
      { start: 0, end: 3 },
      { start: 5, end: 8 },
    ];
    const argv = buildLoudnessAnalysisArgs({
      inputPath: "/data/in.mp4",
      playableRanges,
      analysisChain: "loudnorm=I=-16:print_format=json",
    });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).not.toContain("[0:v]");
    expect(filterComplex).toContain("[a0][a1]concat=n=2:v=0:a=1[ar0];[ar0]anull[outa]");
    expect(filterComplex).toContain("[outa]loudnorm=I=-16:print_format=json[analysis]");
    expect(argv.slice(-3)).toEqual(["-f", "null", "-"]);

    const exportComplex = buildRenderArgs({ ...baseArgs, playableRanges });
    expect(exportComplex[exportComplex.indexOf("-filter_complex") + 1]).toContain("[a0][a1]concat=n=2:v=0:a=1[ar0];[ar0]anull[outa]");
  });

  it("reads an edit pass's file instead of cutting the source again", () => {
    const argv = buildLoudnessAnalysisArgs({ editedAudioPath: "/data/job.edit.mka", analysisChain: "ebur128", speed: 1.25 });
    expect(argv.slice(0, 2)).toEqual(["-i", "/data/job.edit.mka"]);
    const g = argv[argv.indexOf("-filter_complex") + 1];
    expect(g).toBe("[0:a]anull[outa];[outa]atempo=1.25,ebur128[analysis]");
    expect(g).not.toContain("atrim");
  });

  it("rejects invalid ranges like the export does", () => {
    expect(() =>
      buildLoudnessAnalysisArgs({ inputPath: "/in.mp4", playableRanges: [], analysisChain: "loudnorm" })
    ).toThrow(/entire video has been cut/);
  });
});

describe("buildRenderArgs: pre-rendered audio", () => {
  const cuts = [
    { start: 0, end: 3 },
    { start: 5, end: 8 },
  ];

  it("muxes the rendered audio in instead of editing the source's audio in the graph", () => {
    const argv = buildRenderArgs({ ...baseArgs, playableRanges: cuts, audioPath: "/data/a.mka", audioFilter: "volume=2" });
    const filterComplex = argv[argv.indexOf("-filter_complex") + 1];
    expect(filterComplex).not.toContain("[0:a]");
    expect(filterComplex).not.toContain("volume=2");
    expect(argv.slice(0, 5)).toEqual(["-y", "-i", "/data/in.mp4", "-i", "/data/a.mka"]);
    expect(argv.join(" ")).toContain("-map [outv] -map 1:a");
  });

  it("puts the audio after the metadata file, which keeps its own index", () => {
    const argv = buildRenderArgs({ ...baseArgs, metadataPath: "/data/meta.ffmeta", audioPath: "/data/a.mka" });
    expect(argv.slice(1, 7)).toEqual(["-i", "/data/in.mp4", "-i", "/data/meta.ffmeta", "-i", "/data/a.mka"]);
    expect(argv.join(" ")).toContain("-map 2:a -map_metadata 1 -map_chapters 1");
  });
});

describe("chapter metadata", () => {
  it("adds the metadata file as the input after the source and maps its metadata and chapters", () => {
    const argv = buildRenderArgs({ ...baseArgs, metadataPath: "/data/meta.ffmeta" });
    expect(argv.slice(0, 5)).toEqual(["-y", "-i", "/data/in.mp4", "-i", "/data/meta.ffmeta"]);
    expect(argv.join(" ")).toContain("-map_metadata 1 -map_chapters 1");
  });

  it("indexes the metadata input after the logo when there is one", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      logoPath: "/data/logo.png",
      logoPosition: "bottom-right",
      videoWidth: 1920,
      videoHeight: 1080,
      metadataPath: "/data/meta.ffmeta",
    });
    expect(argv.slice(1, 7)).toEqual(["-i", "/data/in.mp4", "-i", "/data/logo.png", "-i", "/data/meta.ffmeta"]);
    expect(argv.join(" ")).toContain("-map_metadata 2 -map_chapters 2");
  });

  it("leaves metadata mapping out entirely when there's no file", () => {
    expect(buildRenderArgs(baseArgs)).not.toContain("-map_chapters");
  });
});

describe("buildAudioOnlyRenderArgs", () => {
  const audio = { inputPath: "/in.mp4", outputPath: "/out", playableRanges: [{ start: 0, end: 10 }] };

  it("encodes MP3 with ID3v2.3 and embeds chapters", () => {
    const argv = buildAudioOnlyRenderArgs({ ...audio, format: "mp3", metadataPath: "/m.ffmeta" });
    expect(argv.join(" ")).toContain("-c:a libmp3lame -b:a 192k -ar 44100 -id3v2_version 3");
    expect(argv.join(" ")).toContain("-map_metadata 1 -map_chapters 1");
    expect(argv.join(" ")).not.toContain("[0:v]");
  });

  it("writes WAV as 16-bit PCM and skips chapters, which WAV can't hold", () => {
    const argv = buildAudioOnlyRenderArgs({ ...audio, format: "wav", metadataPath: "/m.ffmeta" });
    expect(argv.join(" ")).toContain("-c:a pcm_s16le");
    expect(argv).not.toContain("/m.ffmeta");
  });

  it("writes a video export's audio as float PCM in Matroska, with no chapters", () => {
    const argv = buildAudioOnlyRenderArgs({ ...audio, format: "pcm", metadataPath: "/m.ffmeta" });
    expect(argv.join(" ")).toContain("-c:a pcm_f32le -f matroska /out");
    expect(argv).not.toContain("/m.ffmeta");
  });

  it("defaults to AAC in m4a for previews", () => {
    expect(buildAudioOnlyRenderArgs(audio).join(" ")).toContain("-c:a aac -b:a 160k");
  });
});

describe("reframe", () => {
  it("crops to the target aspect at cropX, then scales, before captions and logo", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      captionsPath: "/data/c.ass",
      logoPath: "/data/logo.png",
      logoPosition: "top-right",
      videoWidth: 1080,
      videoHeight: 1920,
      reframe: { width: 1080, height: 1920, cropX: 0.25 },
    });
    const graph = argv[argv.indexOf("-filter_complex") + 1];
    expect(graph).toContain(
      "[outv]crop=w='trunc((if(gt(iw/ih,0.562500),ih*0.562500,iw))/2)*2':h='trunc((if(gt(iw/ih,0.562500),ih,iw/0.562500))/2)*2':x='(iw-ow)*0.2500':y='(ih-oh)/2',scale=1080:1920,setsar=1[reframed]"
    );
    expect(graph.indexOf("[reframed]subtitles")).toBeGreaterThan(-1);
    expect(graph.indexOf("[captioned][logosrc]overlay")).toBeGreaterThan(-1);
  });

  it("clamps cropX and rejects nonsense sizes", () => {
    const argv = buildRenderArgs({ ...baseArgs, reframe: { width: 1080, height: 1080, cropX: 7 } });
    expect(argv[argv.indexOf("-filter_complex") + 1]).toContain("x='(iw-ow)*1.0000'");
    expect(() => buildRenderArgs({ ...baseArgs, reframe: { width: 0, height: 1920, cropX: 0.5 } })).toThrow(
      /Invalid reframe size/
    );
    expect(() => buildRenderArgs({ ...baseArgs, reframe: { width: 1080.5, height: 1920, cropX: 0.5 } })).toThrow();
  });
});

describe("title cards", () => {
  const card = {
    id: "c1",
    type: "card" as const,
    at: 0,
    duration: 3,
    template: "title" as const,
    title: "Welcome",
    background: "#1e3a5f",
    createdAt: 0,
  };
  const items = [
    { kind: "card" as const, card },
    { kind: "source" as const, start: 0, end: 10 },
    { kind: "source" as const, start: 20, end: 30 },
  ];
  const cuts = [{ kind: "cut" as const }, { kind: "cut" as const }];
  const program = { items, joins: cuts, fadeIn: null, fadeOut: null };
  const cardFrame = { width: 1920, height: 1080, textPath: "/data/cards.ass" };
  const graph = (extra: Partial<Parameters<typeof buildRenderArgs>[0]> = {}) => {
    const args = buildRenderArgs({ ...baseArgs, program, cardFrame, ...extra });
    return args[args.indexOf("-filter_complex") + 1];
  };

  it("generates each card as a solid-color segment at the source's size and frame rate", () => {
    expect(graph()).toContain(
      "color=c=0x1E3A5F:s=1920x1080:r=30000/1001:d=3.030,format=yuv420p,setsar=1,tpad=stop_mode=clone:stop_duration=0.1[v0]"
    );
  });

  it("normalizes source segments so they can join the cards", () => {
    // Both stretches of footage follow the card with a plain cut between
    // them, so they share one chain.
    expect(graph()).toContain(",fps=30000/1001,format=yuv420p,setsar=1[v1]");
    expect(graph()).toContain("[0:v]trim=start=0.000:end=30.000,select=");
  });

  it("offsets each join by the durations before it, cards included", () => {
    const outro = { ...card, id: "c2", at: 30 };
    const g = graph({
      program: { items: [...items, { kind: "card" as const, card: outro }], joins: [...cuts, { kind: "cut" as const }], fadeIn: null, fadeOut: null },
    });
    // Cards absorb their joins' overlap, so the footage starts at 3s and the
    // outro's 30ms crossfade ends right at 3+20 = 23s.
    expect(g).toContain("[v0][v1]xfade=transition=fade:duration=0.030:offset=3.000[vx1]");
    expect(g).toContain("[vx1][v2]xfade=transition=fade:duration=0.030:offset=22.970[outv]");
  });

  it("gives cards silence in a shared audio format", () => {
    const g = graph();
    expect(g).toContain(
      "anullsrc=r=48000:cl=stereo,atrim=duration=3.030,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a0]"
    );
    // The two stretches after the card are one run: spliced, then the run
    // joins the card with the usual crossfade.
    expect(g).toContain(
      "[0:a]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,afade=t=out:st=9.985:d=0.015[a1]"
    );
    expect(g).toContain("[a1][a2]concat=n=2:v=0:a=1[ar1];[a0][ar1]acrossfade=d=0.030[outa]");
  });

  it("grades only the footage, then burns card text in before captions", () => {
    const g = graph({
      filterId: "bw",
      captionsPath: "/data/subs.ass",
      videoHeight: 1080,
      videoWidth: 1920,
    });
    expect(g).not.toContain("[outv]hue");
    expect(g).toContain("/TB',hue=s=0");
    expect(g.split(";").find((chain) => chain.startsWith("color="))).not.toContain("hue");
    expect(g.indexOf("subtitles=filename='/data/cards.ass'[carded]")).toBeLessThan(
      g.indexOf("subtitles=filename='/data/subs.ass'")
    );
    expect(g).toMatch(/\[carded\]subtitles=filename='\/data\/subs\.ass'/);
  });

  it("refuses cards without the frame to generate them at, and bad values", () => {
    expect(() => buildRenderArgs({ ...baseArgs, program })).toThrow(/frame size/);
    expect(() => buildRenderArgs({ ...baseArgs, program, cardFrame: { ...cardFrame, width: 0 } })).toThrow(
      /frame size/
    );
    const badColor = { ...program, items: [{ kind: "card" as const, card: { ...card, background: "red" } }, items[1], items[2]] };
    expect(() => buildRenderArgs({ ...baseArgs, program: badColor, cardFrame })).toThrow(/background color/);
  });

  it("adds card silence to audio-only exports", () => {
    const args = buildAudioOnlyRenderArgs({ ...baseArgs, program, format: "mp3" });
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("anullsrc=r=48000:cl=stereo,atrim=duration=3.030");
  });
});

describe("transitions", () => {
  const card = {
    id: "c1",
    type: "card" as const,
    at: 10,
    duration: 3,
    template: "title" as const,
    title: "Part 2",
    background: "#111418",
    createdAt: 0,
  };
  const footage = [
    { kind: "source" as const, start: 0, end: 10 },
    { kind: "source" as const, start: 10, end: 20 },
  ];
  const graphOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];

  it("dips by fading each side's own edge, keeping the usual join and timing", () => {
    const g = graphOf(
      buildRenderArgs({
        ...baseArgs,
        program: { items: footage, joins: [{ kind: "dip", color: "white", seconds: 1 }], fadeIn: null, fadeOut: null },
      })
    );
    expect(g).toContain("fps=30000/1001,fade=t=out:st=9.530:d=0.500:color=white,tpad=");
    expect(g).toContain("fps=30000/1001,fade=t=in:st=0:d=0.500:color=white[v1]");
    expect(g).toContain("[v0][v1]xfade=transition=fade:duration=0.030:offset=10.000[outv]");
    expect(g).toContain("asetpts=PTS-STARTPTS,afade=t=out:st=9.730:d=0.300[a0]");
    expect(g).toContain("asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.300[a1]");
  });

  it("crossfades into and out of a card by growing the card, so the footage keeps its timing", () => {
    const g = graphOf(
      buildRenderArgs({
        ...baseArgs,
        cardFrame: { width: 1920, height: 1080, textPath: "/data/cards.ass" },
        program: {
          items: [footage[0], { kind: "card" as const, card }, footage[1]],
          joins: [
            { kind: "crossfade", seconds: 0.8 },
            { kind: "crossfade", seconds: 0.8 },
          ],
          fadeIn: null,
          fadeOut: null,
        },
      })
    );
    // 3s card + 0.8s blended in on each side.
    expect(g).toContain(":d=4.600,format=yuv420p,setsar=1,tpad=");
    expect(g).toContain("[v0][v1]xfade=transition=fade:duration=0.800:offset=9.200[vx1]");
    // The footage after the card starts 13s in, exactly as without the blend.
    expect(g).toContain("[vx1][v2]xfade=transition=fade:duration=0.800:offset=13.000[outv]");
    expect(g).toContain("anullsrc=r=48000:cl=stereo,atrim=duration=4.600");
    expect(g).toContain("[a0][a1]acrossfade=d=0.800[ax1]");
  });

  it("fades the episode in from and out to a color", () => {
    const g = graphOf(
      buildRenderArgs({
        ...baseArgs,
        program: {
          items: footage,
          joins: [{ kind: "cut" }],
          fadeIn: { color: "black", seconds: 1.5 },
          fadeOut: { color: "black", seconds: 2 },
        },
      })
    );
    // One chain for both stretches: the fade-out ends it, 19.97s in.
    expect(g).toContain("fade=t=in:st=0:d=1.500:color=black,fade=t=out:st=18.000:d=2.000:color=black[v0]");
    expect(g).toContain("afade=t=in:st=0:d=1.000");
    expect(g).toContain("afade=t=out:st=9.000:d=1.000[a1]");
  });

  it("never lets a transition take more than half of a short segment", () => {
    const g = graphOf(
      buildRenderArgs({
        ...baseArgs,
        program: {
          items: [{ kind: "source" as const, start: 0, end: 0.6 }, footage[1]],
          joins: [{ kind: "dip", color: "black", seconds: 2 }],
          fadeIn: null,
          fadeOut: null,
        },
      })
    );
    expect(g).toContain("fade=t=out:st=0.330:d=0.300:color=black");
  });

  it("refuses a program whose joins don't match its items", () => {
    expect(() =>
      buildRenderArgs({ ...baseArgs, program: { items: footage, joins: [], fadeIn: null, fadeOut: null } })
    ).toThrow(/joins/);
  });
});

describe("scene padding", () => {
  const items = [
    { kind: "source" as const, start: 0, end: 10 },
    { kind: "source" as const, start: 10, end: 20, pad: { scale: 0.8, color: "#ff0000" } },
  ];
  const program = { items, joins: [{ kind: "cut" as const }], fadeIn: null, fadeOut: null };
  const padFrame = { width: 1920, height: 1080 };
  const graph = (extra: Partial<Parameters<typeof buildRenderArgs>[0]> = {}) => {
    const args = buildRenderArgs({ ...baseArgs, program, padFrame, ...extra });
    return args[args.indexOf("-filter_complex") + 1];
  };

  it("shrinks a padded scene and pads it back out to the source's size", () => {
    expect(graph()).toContain(
      "[0:v]trim=start=10.000:end=20.000" +
        ",setpts=PTS-STARTPTS,fps=30000/1001,format=yuv420p,setsar=1,scale=1536:864,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0xFF0000,setsar=1[v1]"
    );
  });

  it("leaves unpadded scenes at full frame and grades per segment so the border keeps its color", () => {
    const g = graph({ filterId: "bw" });
    expect(g).toContain("[0:v]trim=start=0.000:end=10.030,setpts=PTS-STARTPTS,hue=s=0");
    expect(g.split(";").find((chain) => chain.endsWith("[v0]"))).not.toContain(",pad=");
    expect(g).not.toContain("[outv]hue");
  });

  it("refuses padding without the frame size, and bad values", () => {
    expect(() => buildRenderArgs({ ...baseArgs, program })).toThrow(/frame size/);
    const bad = (pad: { scale: number; color: string }) => ({
      ...program,
      items: [items[0], { ...items[1], pad }],
    });
    expect(() => buildRenderArgs({ ...baseArgs, program: bad({ scale: 0.8, color: "red" }), padFrame })).toThrow(
      /padding color/
    );
    expect(() => buildRenderArgs({ ...baseArgs, program: bad({ scale: 1.2, color: "#ff0000" }), padFrame })).toThrow(
      /padding size/
    );
  });
});

describe("B-roll", () => {
  const frame = { width: 1920, height: 1080 };
  const video = {
    path: "/data/media/clip.mp4",
    image: false,
    start: 12,
    end: 17,
    offset: 2,
    mode: "full" as const,
    corner: "top-right" as const,
  };
  const image = { ...video, path: "/data/media/photo.png", image: true, mode: "pip" as const, start: 30, end: 34 };
  const render = (extra: Partial<Parameters<typeof buildRenderArgs>[0]> = {}) =>
    buildRenderArgs({ ...baseArgs, broll: { frame, overlays: [video, image] }, ...extra });
  const graphOf = (args: string[]) => args[args.indexOf("-filter_complex") + 1];

  it("adds each file as an input after the source, looping images for their slot", () => {
    const args = render();
    expect(args.slice(0, 11)).toEqual([
      "-y",
      "-i",
      "/data/in.mp4",
      "-i",
      "/data/media/clip.mp4",
      "-loop",
      "1",
      "-t",
      "4.500",
      "-i",
      "/data/media/photo.png",
    ]);
  });

  it("trims video B-roll from its offset, holds its last frame, and fills the frame when full screen", () => {
    expect(graphOf(render())).toContain(
      "[1:v]trim=start=2.000:duration=5.000,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=5.000,scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,setpts=PTS-STARTPTS+12.000/TB[broll0]"
    );
  });

  it("shows each piece only in its slot, picture-in-picture in its corner", () => {
    const g = graphOf(render());
    expect(g).toContain("[outv][broll0]overlay=x=0:y=0:enable='between(t,12.000,17.000)':eof_action=pass[brolled0]");
    expect(g).toContain("[2:v]scale=614:-2,setsar=1,setpts=PTS-STARTPTS+30.000/TB[broll1]");
    expect(g).toContain(
      "[brolled0][broll1]overlay=x=main_w-overlay_w-44:y=44:enable='between(t,30.000,34.000)':eof_action=pass[brolled1]"
    );
  });

  it("shifts the logo and metadata inputs past the B-roll", () => {
    const args = render({
      logoPath: "/data/logo.png",
      logoPosition: "bottom-right",
      videoWidth: 1920,
      videoHeight: 1080,
      metadataPath: "/data/meta.ffmeta",
    });
    expect(graphOf(args)).toContain("[3:v]format=rgba");
    expect(args[args.indexOf("-map_metadata") + 1]).toBe("4");
  });

  it("refuses bad timing or modes", () => {
    expect(() => buildRenderArgs({ ...baseArgs, broll: { frame, overlays: [{ ...video, end: 12 }] } })).toThrow(/timing/);
    expect(() =>
      buildRenderArgs({ ...baseArgs, broll: { frame, overlays: [{ ...video, mode: "zoom" as "full" }] } })
    ).toThrow(/mode/);
  });
});

describe("export speed", () => {
  const graph = (argv: string[]) => argv[argv.indexOf("-filter_complex") + 1];

  it("leaves a 1x export untouched", () => {
    expect(buildRenderArgs({ ...baseArgs, speed: 1 })).toEqual(buildRenderArgs(baseArgs));
  });

  it("speeds up the finished frame last, keeping the source frame rate", () => {
    const argv = buildRenderArgs({
      ...baseArgs,
      speed: 1.5,
      captionsPath: "/c.ass",
      logoPath: "/logo.png",
      logoPosition: "top-right",
      videoWidth: 1920,
      videoHeight: 1080,
    });
    const chains = graph(argv).split(";");
    expect(chains.at(-1)).toMatch(/setpts=PTS\/1\.5,fps=30000\/1001\[sped\]$/);
    expect(argv[argv.indexOf("-map") + 1]).toBe("[sped]");
  });

  it("time-stretches the audio before the cleanup chain", () => {
    const argv = buildAudioOnlyRenderArgs({
      inputPath: "/in.mp4",
      outputPath: "/out.mp3",
      playableRanges: [{ start: 0, end: 10 }],
      audioFilter: "highpass=f=80",
      format: "mp3",
      speed: 1.25,
    });
    expect(graph(argv)).toContain("[outa]atempo=1.25,highpass=f=80[cleana]");
  });

  it("applies the speed when measuring loudness too", () => {
    const argv = buildLoudnessAnalysisArgs({
      inputPath: "/in.mp4",
      playableRanges: [{ start: 0, end: 10 }],
      analysisChain: "ebur128",
      speed: 2,
    });
    expect(graph(argv)).toContain("[outa]atempo=2,ebur128[analysis]");
  });

  it("takes speeds in 0.05 steps, written without float noise", () => {
    const argv = buildLoudnessAnalysisArgs({
      inputPath: "/in.mp4",
      playableRanges: [{ start: 0, end: 10 }],
      analysisChain: "ebur128",
      speed: 1.1000000000000003,
    });
    expect(graph(argv)).toContain("[outa]atempo=1.1,ebur128[analysis]");
  });

  it("refuses a speed that isn't offered", () => {
    expect(() => buildRenderArgs({ ...baseArgs, speed: 1.33 })).toThrow(/Invalid speed/);
    expect(() =>
      buildAudioOnlyRenderArgs({ inputPath: "/in.mp4", outputPath: "/o.mp3", playableRanges: [{ start: 0, end: 1 }], speed: 0 })
    ).toThrow(/Invalid speed/);
  });
});

describe("audio edit pass", () => {
  /** Total length of the atrim'd footage + card silence, minus crossfade overlaps: what the graph outputs. */
  function outputLength(g: string): number {
    let total = 0;
    for (const m of g.matchAll(/atrim=start=([\d.]+):end=([\d.]+)/g)) total += Number(m[2]) - Number(m[1]);
    for (const m of g.matchAll(/atrim=duration=([\d.]+)/g)) total += Number(m[1]);
    for (const m of g.matchAll(/acrossfade=d=([\d.]+)/g)) total -= Number(m[1]);
    return total;
  }

  it("cuts the program once to float PCM, with no cleanup or speed", () => {
    const argv = buildAudioEditArgs({ inputPath: "/in.mp4", outputPath: "/job.edit.mka", playableRanges: [{ start: 0, end: 3 }, { start: 5, end: 8 }] });
    const g = argv[argv.indexOf("-filter_complex") + 1];
    expect(g).toContain("concat=n=2:v=0:a=1");
    expect(g).not.toContain("atempo");
    expect(argv.slice(-6)).toEqual(["[outa]", "-c:a", "pcm_f32le", "-f", "matroska", "/job.edit.mka"]);
  });

  it("keeps the program exactly as long as the edit, however many cuts", () => {
    // 177 stretches like a long, heavily cut episode, some shorter than a join.
    const playableRanges = Array.from({ length: 177 }, (_, i) => ({ start: i * 3, end: i * 3 + (i % 7 === 0 ? 0.02 : 2.5) }));
    const edited = playableRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
    const g = buildAudioEditArgs({ inputPath: "/in.mp4", outputPath: "/e.mka", playableRanges }).join(" ");
    expect(outputLength(g)).toBeCloseTo(edited, 2);
    expect(g.match(/concat=n=177/g)).toHaveLength(1);
    expect(g).not.toContain("acrossfade");
  });
});
