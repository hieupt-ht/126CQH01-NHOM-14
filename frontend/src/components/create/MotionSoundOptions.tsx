import type { useMotionJob } from "../../hooks/useMotionJob";
import "./MotionSoundOptions.css";

type SoundOptions = Pick<ReturnType<typeof useMotionJob>,
  "soundEnabled" | "withSound" | "setWithSound" | "soundPrompt" | "setSoundPrompt" | "prompt" | "suggest" | "suggestionKind">;

export default function MotionSoundOptions({ job, disabled }: { job: SoundOptions; disabled: boolean }) {
  if (!job.soundEnabled) return null;
  return <div className="motion-sound-options">
    <label className="motion-sound-options__toggle">
      <input type="checkbox" checked={job.withSound} disabled={disabled}
        onChange={event => {
          const enabled = event.target.checked;
          job.setWithSound(enabled);
          if (enabled && job.prompt.trim() && !job.soundPrompt.trim()) void job.suggest(true);
        }} />
      Thêm âm thanh
    </label>
    {job.withSound && <>
      <label className="motion-sound-options__field">
        Mô tả hiệu ứng âm thanh
        <textarea value={job.soundPrompt} maxLength={500} rows={2} disabled={disabled}
          placeholder="Mô tả âm thanh phù hợp với ảnh và chuyển động…"
          onChange={event => job.setSoundPrompt(event.target.value)} />
      </label>
      <button type="button" className="studio-button studio-button--subtle"
        disabled={disabled || !job.prompt.trim()} aria-busy={job.suggestionKind === "sound"} onClick={() => void job.suggest(true)}>
        {job.suggestionKind === "sound" ? "Đang gợi ý âm thanh…" : "Gợi ý âm thanh"}
      </button>
      {/^(tiếng mèo kêu tự nhiên)[.!]?$/iu.test(job.soundPrompt.trim()) &&
        <small>Sử dụng bản thu tiếng mèo thật.</small>}
      <small>Gợi ý dựa vào chủ thể và hành động trong ảnh. Với động vật, hãy ghi rõ loài và tiếng kêu tự nhiên. Hiệu ứng không kèm lời thoại hay nhạc nền.</small>
    </>}
  </div>;
}
