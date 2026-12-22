package io.github.machuthram.deskroom;

import java.net.URI;
import java.util.Locale;

/** The rules for the address someone types. Plain Java, so build.sh can check them on the build machine. */
final class Address {
    /** "myserver:8443" → "https://myserver:8443/". Throws with a message for the person when it can't be an address. */
    static String parse(String typed) {
        String s = typed == null ? "" : typed.trim();
        if (s.isEmpty()) throw new IllegalArgumentException("Type the address you open Deskroom at in a browser.");
        if (!s.contains("://")) s = "https://" + s;
        URI u;
        try { u = new URI(s); } catch (Exception e) { u = null; }
        String scheme = u == null || u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
        if (u == null || u.getHost() == null || !(scheme.equals("https") || scheme.equals("http")))
            throw new IllegalArgumentException("That isn't a web address. One looks like https://myserver:8443");
        return scheme + "://" + u.getHost().toLowerCase(Locale.ROOT) + (u.getPort() == -1 ? "" : ":" + u.getPort()) + "/";
    }

    public static void main(String[] args) { // self-check, run by build.sh
        same(parse(" myserver:8443 "), "https://myserver:8443/");
        same(parse("HTTP://192.168.1.5:8080/login.html"), "http://192.168.1.5:8080/");
        same(parse("https://me:secret@Desk.Example.org"), "https://desk.example.org/"); // a password in the address is never kept
        same(parse("http://[fd00::5]:8080"), "http://[fd00::5]:8080/");
        for (String bad : new String[] { null, "", "   ", "ftp://desk", "https://", "my server", "javascript:alert(1)", "file:///etc/hosts" }) {
            try { parse(bad); throw new AssertionError("took " + bad); } catch (IllegalArgumentException expected) { /* refused */ }
        }
        System.out.println("address checks passed");
    }

    static void same(String got, String want) { if (!got.equals(want)) throw new AssertionError(got + " is not " + want); }
}
