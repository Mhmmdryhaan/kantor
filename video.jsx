import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, Composition, OffthreadVideo, registerRoot, staticFile, useCurrentFrame, interpolate } from "remotion";

const Adegan = ({ file, teks, lama, i }) => {
  const f = useCurrentFrame();
  // zoom pelan, bergantian masuk dan keluar
  const skala = interpolate(f, [0, lama], i % 2 ? [1.14, 1.02] : [1.02, 1.14]);
  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {file.endsWith(".mp4") ? (
        <OffthreadVideo muted src={staticFile(file)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      ) : (
        <Img src={staticFile(file)} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${skala})` }} />
      )}
      <div style={{ position: "absolute", left: 70, right: 150, bottom: 380, textAlign: "center", color: "white",
        font: "800 58px sans-serif", lineHeight: 1.25, textShadow: "0 0 12px black, 0 4px 6px black" }}>{teks}</div>
    </AbsoluteFill>
  );
};

const Video = ({ gambar, teks, suara, frame }) => {
  // lama tiap adegan mengikuti panjang narasinya
  const bobot = gambar.map((_, i) => Math.max((teks[i] || "").length, 20));
  const total = bobot.reduce((a, b) => a + b, 0);
  let jalan = 0;
  return (
    <AbsoluteFill>
      {gambar.map((file, i) => {
        const dari = Math.round((jalan / total) * frame);
        jalan += bobot[i];
        const lama = Math.round((jalan / total) * frame) - dari;
        return (
          <Sequence key={file} from={dari} durationInFrames={lama}>
            <Adegan file={file} teks={teks[i]} lama={lama} i={i} />
          </Sequence>
        );
      })}
      {suara ? <Audio src={staticFile(suara)} /> : null}
    </AbsoluteFill>
  );
};

registerRoot(() => (
  <Composition id="video" component={Video} width={1080} height={1920} fps={30} durationInFrames={1800}
    defaultProps={{ gambar: [], teks: [], suara: "", frame: 1800 }}
    calculateMetadata={({ props }) => ({ durationInFrames: props.frame })} />
));
