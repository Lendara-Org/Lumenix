import { useEffect, useState } from "react";

/**
 * The moving card, only on phones that can hand a file to another app. It is fetched
 * ahead, because the share menu opens only right after a tap. The PNG is also
 * available on devices that cannot share video.
 */
export function useShareVideo(page: string, enabled: boolean) {
  const [video, setVideo] = useState<File>();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    fetch(`/p/${page}.mp4`)
      .then(async (response) => {
        if (!response.ok) return;
        const file = new File([await response.blob()], `peep-${page}.mp4`, { type: "video/mp4" });
        if (current && file.size) setVideo(file);
      })
      // The PNG and the link still work if the video cannot be loaded.
      .catch(() => undefined);
    return () => {
      current = false;
      setVideo(undefined);
    };
  }, [page, enabled]);

  return video;
}
