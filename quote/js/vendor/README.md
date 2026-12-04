# 고정 버전 라이브러리

빌드 과정이 없어서 npm 패키지의 배포 파일을 그대로 복사해 둔 것입니다. 외부 CDN은 쓰지 않습니다.

| 파일 | 라이브러리 | 버전 | 라이선스 | 패키지 안 원본 | sha256 |
| --- | --- | --- | --- | --- | --- |
| `preact.js` | Preact | 10.29.8 | MIT | `dist/preact.module.js` | `1f7e61dd00f5658747a6a9fafa63382dfc1e27d9d5e01c77d5c9937931cc24e7` |
| `hooks.js` | Preact Hooks | 10.29.8 | MIT | `hooks/dist/hooks.module.js` | `30dd71b42c082a31b4efe96c6df14960dd638193e17846ebf2e4e76b9708d861` |
| `htm.js` | htm | 3.1.1 | Apache-2.0 | `dist/htm.module.js` | `97fee966868ba1d6b69527c251580098464736935c626b5e886eee97c6fb8342` |
| `fflate.js` | fflate | 0.8.3 | MIT | `esm/browser.js` | `04af597b1e8bfa535df37f9d93c2f99e9456e8d5b5f5031c0e66eaf1a00e7eb1` |

원본에서 바꾼 것

- 맨 위에 이름·버전·라이선스 한 줄을 붙였습니다.
- `preact.js`, `hooks.js`: 끝의 `sourceMappingURL` 줄을 뺐습니다.
- `hooks.js`: `from"preact"` 를 `from"./preact.js"` 로 바꿨습니다(브라우저가 바로 읽도록).

`ui.js`는 위 파일들을 한 곳에서 내보내는 이 프로젝트의 파일입니다. 라이선스 전문은 `LICENSE-*.txt`에 있습니다.

버전을 올릴 때: `npm pack <이름>@<버전>`으로 받은 패키지에서 같은 파일을 꺼내 위와 같이 고치고, 이 표의 버전과 sha256을 바꿉니다.
