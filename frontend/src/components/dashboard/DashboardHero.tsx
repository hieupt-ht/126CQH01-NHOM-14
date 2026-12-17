import Icon from '../ui/Icon';
import StudioHero from './StudioHero';
export default function DashboardHero({ onWelcome }: { onWelcome: () => void }) {
  return <StudioHero id="dashboard-title" eyebrow="KHÔNG GIAN SÁNG TẠO VỚI AI"
    title={<>Biến ý tưởng<br />thành <span>hiện thực.</span></>}
    description={<>Một dòng mô tả. Một thế giới mới.<br />Khơi nguồn sáng tạo cùng FLUX STUDIO.</>}>
    <ul className="dashboard-hero__features" aria-label="Tính năng FLUX Studio">
      <li><Icon name="shield" size={17} />Tự do ý tưởng</li>
      <li><Icon name="bolt" size={17} />Sáng tạo cùng FLUX</li>
      <li><Icon name="image" size={17} />Lưu giữ cảm hứng</li>
    </ul>
    <button type="button" className="studio-button studio-button--primary dashboard-hero__welcome"
      aria-haspopup="dialog" onClick={onWelcome}>
      <Icon name="sparkles" size={17} />
      Khám phá FLUX Studio
      <Icon name="arrow" size={16} />
    </button>
  </StudioHero>;
}
