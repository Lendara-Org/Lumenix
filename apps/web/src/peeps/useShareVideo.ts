import { useEffect, useState } from "react";

/**
 * The moving card, only on phones that can hand a file to another app. It is fetched
 * ahead, because the share menu opens only right after a tap. Without it, sharing
 * uses a link to X, which shows a still picture.
 */
export function useShareVideo(page: string) {
  const [video, setVideo] = useState<File>();

  useEffect(() => {
    if (!matchMedia("(pointer: coarse)").matches || !("canShare" in navigator)) return;
    let current = true;
    fetch(`/p/${page}.mp4`)
      .then(async (response) => {
        if (!response.ok) return;
        const file = new File([await response.blob()], `peep-${page}.mp4`, { type: "video/mp4" });
        if (current && navigator.canShare({ files: [file] })) setVideo(file);
      })
      // Offline or blocked: the link to X still works.
      .catch(() => undefined);
    return () => {
      current = false;
      setVideo(undefined);
    };
  }, [page]);

  return {
    video,
    forget: () => {
      setVideo(undefined);
    },
  };
}
