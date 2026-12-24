// 옛 웹뷰(안드로이드의 화면 부품)를 위한 것 두 가지. 이 파일만은 아주 옛 웹뷰도 읽게 옛 문법(ES5)으로 써요: let · => · ?. 을 쓰지 않아요.
// 앱의 다른 글은 웹뷰 80부터 읽을 수 있어요(inventory/README.md의 '쓸 수 있는 폰').
(function () {
  'use strict';

  // 1. 웹뷰 80~85에 없는 것 하나(replaceChildren은 86부터)를 채워요.
  var P = window.Element.prototype;
  if (!P.replaceChildren) {
    P.replaceChildren = function () {
      this.textContent = '';
      this.append.apply(this, arguments);
    };
  }

  // 2. 5초가 지나도 앱(inv/main.js)이 안 켜졌으면 빈 화면 대신 안내를 보여요. 폰이 느려서 늦게라도 켜지면 지워요.
  var note = document.getElementById('old-webview');
  var timer = setTimeout(function () {
    note.hidden = false;
  }, 5000);
  window.gpStarted = function () {
    clearTimeout(timer);
    note.hidden = true;
  };
}());
