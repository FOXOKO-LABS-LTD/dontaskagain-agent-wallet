// 0.3.20: the connector address of a chat app (the wallet's Signer + /mcp), big, with «Copy» — in «Connect a chat app»
// and in «Connect agent» → «Chat app». Where to paste it in Claude.ai and ChatGPT, in one line each.
import { chatMcpUrl } from '../../lib/oauth';
import { Copy, More } from './ui';
import { t } from '../../i18n';

export function McpAddress({ signerUrl, where = true }: { signerUrl: string; where?: boolean }) {
  const url = chatMcpUrl(signerUrl);
  return (
    <div className="mcp-address">
      <div className="mcp-url mono" dir="ltr" data-mcp-url={url}>{url}</div>
      <div className="row" style={{ marginTop: 6 }}><Copy text={url} label={t('oauth.copyUrl')} small /></div>
      {where && <ul className="small mcp-where">
        <li><b>Claude.ai</b>: {t('oauth.whereClaude')}</li>
        <li><b>ChatGPT</b>: {t('oauth.whereChatgpt')}</li>
      </ul>}
      {where && <div className="small"><More to="chat-app" /></div>}
    </div>
  );
}
