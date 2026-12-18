import { MAIL_BG_CID, MAIL_LOGO_CID } from './verification-mail-assets.helper.ts';

export const renderUserCodeMailHtml = (
  code: string,
  validity: string,
  title: '注册验证码' | '重置密码验证码',
): string => `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
  </head>
  <body bgcolor="#fffaf1" style="margin:0;padding:0;background:#fffaf1;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;color:#40362f;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf1" style="width:100%;background:#fffaf1;">
      <tr>
        <td align="center" style="padding:40px 20px;">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:480px;background:#ffffff;border:1px solid #f0e3d0;border-radius:16px;overflow:hidden;">
            <tr>
              <td align="center" background="cid:${MAIL_BG_CID}" style="padding:36px 28px;text-align:center;background-color:#ffffff;background-image:url('cid:${MAIL_BG_CID}');background-size:cover;background-position:center;background-repeat:no-repeat;">
                <img src="cid:${MAIL_LOGO_CID}" alt="moelian" width="132" height="44" style="display:block;margin:0 auto 20px;border:0;outline:none;text-decoration:none;">
                <h1 style="margin:0 0 20px;font-size:22px;font-weight:600;color:#40362f;">${title}</h1>
                <div style="margin:0 auto 24px;padding:16px 20px;background:#fffaf1;background:rgba(255,250,241,0.92);border-radius:12px;border:1px dashed #e6c6a3;">
                  <span style="font-size:36px;font-weight:700;letter-spacing:10px;color:#40362f;">${code}</span>
                </div>
                <p style="margin:0 0 12px;font-size:15px;line-height:1.7;color:#40362f;">${validity}内有效，请勿泄露给他人</p>
                <p style="margin:0;font-size:13px;line-height:1.8;color:#71665d;">非本人操作请忽略此邮件</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
