# 대역 서재

문헌(PDF·Word·텍스트·사진)을 원문 · 단어·구문 · 직역 · 자연스러운 번역 · 의미와 해석으로 옮기는 개인용 앱.
서버 없이 브라우저(PWA)에서만 동작합니다. 모든 데이터는 기기의 IndexedDB에 저장되고, 번역과 글자 읽기(OCR)만
사용자가 입력한 Claude API 키로 Anthropic API를 직접 호출합니다.

## 개발
    npm install
    npm run dev      # 개발 서버
    npm run build    # dist/ 생성 (정적 파일, 어느 정적 호스팅에든 올릴 수 있음)

## 배포
- GitHub Pages: 저장소 Settings → Pages → Source를 "GitHub Actions"로 두고 main에 push (.github/workflows/pages.yml)
- Cloudflare Pages / Netlify: 빌드 명령 `npm run build`, 출력 폴더 `dist`
