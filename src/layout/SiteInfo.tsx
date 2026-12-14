import { Github } from 'lucide-react';
import { t } from '../i18n';
import './site-footer.css';

export default function SiteInfo() {
  return (
    <footer className="site-footer">
      <div className="site-credit">
        <span>{t('非官方剧情索引 · 游戏素材')}</span>{' '}
        <a href="https://idolypride.jp/" target="_blank" rel="noreferrer">
          <strong>© 2019 Project IDOLY PRIDE</strong>
        </a>
      </div>
      <div className="site-info">
        <a
          href="https://github.com/DreamGallery/Idoly-Viewer"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('网页源代码 GitHub 仓库')}
        >
          <Github size={14} aria-hidden="true" />
          GitHub
        </a>
        <span className="site-info-divider" aria-hidden="true">·</span>
        <span className="site-info-version">
          {t(import.meta.env.DEV ? '开发预览 · {revision}' : '版本 · {revision}', { revision: __APP_REVISION__ })}
        </span>
      </div>
    </footer>
  );
}
