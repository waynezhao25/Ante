"use client";

import { useRef, useState } from "react";
import { Play } from "lucide-react";

export default function PostVideo({ src, title }: { src: string; title: string }) {
  const player = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [duration, setDuration] = useState<number>();
  const seconds = duration ? Math.floor(duration) : 0;

  return (
    <div className="profile-post-video">
      <video ref={player} src={src} controls={started} playsInline preload="metadata" aria-label={title}
        onLoadedMetadata={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration);
        }} />
      {!started && (
        <>
          <button type="button" className="profile-post-play" aria-label={`Play ${title}`}
            onClick={() => {
              setStarted(true);
              void player.current?.play().catch(() => {});
            }}>
            <Play size={17} aria-hidden="true" />
          </button>
          {seconds > 0 && <span className="profile-video-duration">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>}
        </>
      )}
    </div>
  );
}
