import Link from "next/link";

export const metadata = { title: "개인정보 처리방침 · 이음로그" };

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-14 leading-7">
      <Link href="/" className="text-sm text-blue-700">이음로그</Link>
      <h1 className="mt-8 text-3xl">개인정보 처리방침</h1>
      <p className="mt-3">이음로그(EUMLOG) · TEAM MAZE / FACTLINE · 기기 보관 방식 버전 1.1</p>
      <section className="mt-8"><h2>계정과 로그인</h2>
        <p>게스트는 이름이나 이메일 없이 시작합니다. 브라우저에 서명된 쿠키를 두어 같은 게스트 보관함을 다시 엽니다. 재방문 쿠키는 게스트 진입 시점부터 최대 1년간 유지되며 보관함을 열려면 별도의 기기 암호가 필요합니다.</p>
        <p>Google 가입·로그인을 선택하면 Google에서 발급한 인증 정보를 받아 계정을 확인합니다. 서버에는 계정 식별자와 비밀 키로 변환한 이메일·Google 식별자를 보관합니다. 이메일 가입을 사용한 경우 비밀번호 검증값도 보관합니다. 브라우저는 로그인 상태를 유지하는 쿠키를 사용합니다.</p>
      </section>
      <section className="mt-8"><h2>사건 원본과 분석</h2>
        <p>실명, 원본 파일, 녹음, 전사문, 실명과 가명 대응표, 관계도와 확인 기록은 사용 기기의 브라우저 보관함에 암호화해 저장합니다. 인물·관계·시점 분석, 자료에 대한 질문, 법률 근거 검색, 상담 준비 요약은 브라우저 안의 내장 엔진이 처리하며 이 과정에서 자료를 전송하지 않습니다.</p>
        <p className="mt-3">확장 AI는 선택 기능입니다. 사용자가 확장 AI를 고르고, 가릴 표현을 확인한 본문·질문·기준일의 전송에 동의한 요청에 한해, 그 익명 본문을 웹 서버를 거쳐 Anthropic의 Claude API 또는 운영자가 연결한 분석 PC로 보내 답변을 만듭니다. 사용자가 남겨 둔 문맥이나 고유 표현으로도 사람을 알아볼 수 있으므로 전송 전 미리보기를 직접 확인해 주세요. 이음로그는 이 요청과 결과를 서버 데이터베이스나 기록에 저장하지 않고 사용자 자료로 모델을 추가 학습하지 않습니다. Anthropic에 전송된 내용의 처리와 보관 기간은 Anthropic의 약관과 개인정보 처리방침을 따릅니다.</p>
      </section>
      <section className="mt-8"><h2>외부 서비스와 전달</h2>
        <p>Google은 인증을, Vercel은 웹과 계정 저장을, Cloudflare는 분석 PC 연결을 제공하며, 확장 AI를 선택한 요청에는 Anthropic이 답변 생성을 제공합니다. 음성·문자 변환은 공개 모델을 처음 내려받은 뒤 기기에서 실행합니다. 호스팅·모델 배포 서비스에는 접속 IP 등 통신 정보가 전달될 수 있습니다. 선택한 자료를 공유하면 기기에서 암호화 파일과 별도 토큰이 만들어집니다. 사용자가 두 가지를 전달한 상대방은 원문을 열 수 있습니다.</p>
      </section>
      <section className="mt-8"><h2>보관과 삭제</h2>
        <p>계정 정보는 탈퇴할 때까지 보관합니다. 이전 버전에 서버 자료가 남아 있다면 기기 가져오기 후 서버 사본 삭제를 선택할 수 있습니다. 계정을 삭제하면 계정과 남은 서버 사본의 삭제를 요청합니다. 기기 원본은 해당 브라우저의 사이트 저장 공간을 지우면 삭제됩니다. 백업·전달 파일과 받은 사람이 보관하는 사본은 각 보관자가 관리합니다.</p>
        <Link href="/account-deletion" className="mt-3 inline-block text-blue-700">계정 및 서버 자료 삭제</Link>
      </section>
      <section className="mt-8"><h2>문의</h2>
        <p>서비스 운영 문의는 프로젝트 문의 창구에서 접수합니다. 공개 게시물에는 실명, 이메일, 사건 내용, 파일, 토큰을 적지 마세요.</p>
        <a href="https://github.com/yhkwon2004/FACTLINE/issues" className="text-blue-700">이음로그 운영 문의</a>
      </section>
    </main>
  );
}
