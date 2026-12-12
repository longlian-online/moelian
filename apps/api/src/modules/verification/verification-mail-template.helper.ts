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
  <body bgcolor="#fffaf1" style="margin:0;padding:0;background:#fffaf1;font-family:Arial,'Microsoft YaHei',sans-serif;color:#40362f;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf1" style="width:100%;background:#fffaf1;">
      <tr>
        <td align="center" style="padding:40px 20px;">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf1" style="width:100%;max-width:480px;background:#fffaf1;">
            <tr>
              <td align="center" style="padding:0 12px;text-align:center;">
                <img src="https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/moelian-logo.png"
                  alt="moelian" width="240" height="80"
                  style="display:block;width:240px;max-width:100%;height:auto;margin:0 auto 32px;">
                <h1 style="margin:0 0 24px;font-size:22px;">${title}</h1>
                <p style="margin:0 0 24px;font-size:36px;font-weight:bold;letter-spacing:8px;">${code}</p>
                <p style="margin:0 0 12px;font-size:15px;line-height:1.7;">请在 ${validity}内使用此验证码。</p>
                <p style="margin:0;font-size:13px;line-height:1.8;color:#71665d;">请勿将验证码提供给他人。<br>若非本人操作，请忽略此邮件。</p>
                <img src="https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/novel-share-yuri-hands.png"
                  alt="" width="360" style="display:block;width:360px;max-width:100%;height:auto;margin:32px auto 0;">
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
