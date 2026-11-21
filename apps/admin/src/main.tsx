import '@ant-design/v5-patch-for-react-19';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { adminTheme } from './design-system/theme';
import { App } from './app/App';
import './design-system/tokens.css';
import './design-system/styles.css';
import '@hotel/announcement-ui/styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      button={{ autoInsertSpace: false }}
      locale={zhCN}
      theme={adminTheme}
      modal={{ centered: true }}
      renderEmpty={() => <div className="empty-state">暂无数据</div>}
    >
      <App />
    </ConfigProvider>
  </StrictMode>,
);
