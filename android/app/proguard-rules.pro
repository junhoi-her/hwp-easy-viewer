# JS 에서 부르는 인터페이스 메서드는 이름이 바뀌면 안 된다.
-keepclassmembers class dev.easyhwp.viewer.PrintBridge {
    @android.webkit.JavascriptInterface <methods>;
}
