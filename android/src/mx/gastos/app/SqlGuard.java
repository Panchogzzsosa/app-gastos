package mx.gastos.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Lista de rechazo del puente (sin dependencias de android.*, probable en la JVM de escritorio).
 * Trabaja sobre tokens: comentarios, literales y espacios nunca pueden ocultar ni inventar palabras.
 */
final class SqlGuard {
    static final int QUERY = 0;
    static final int EXEC = 1;

    enum Kind { SELECT, INSERT, OTHER }

    static final class GuardException extends Exception {
        final String code;

        GuardException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static final Set<String> BANNED_ANYWHERE = new HashSet<>(Arrays.asList(
            "attach", "detach", "pragma", "load_extension", "vacuum", "trigger"));
    private static final Set<String> BANNED_FIRST = new HashSet<>(Arrays.asList(
            "begin", "commit", "end", "rollback", "savepoint", "release"));
    private static final Set<String> EXEC_FIRST = new HashSet<>(Arrays.asList(
            "insert", "update", "delete", "replace", "create", "alter", "with"));
    private static final String ALLOWED_RAW_UPDATE =
            "update raw_notifications set processed_at = ? , process_status = ? where id = ?";

    private SqlGuard() {}

    private static final class Tok {
        final String t;
        final char k; // w palabra, q identificador entrecomillado, l literal, n numero, s simbolo

        Tok(String t, char k) {
            this.t = t;
            this.k = k;
        }

        boolean word(String w) {
            return k == 'w' && t.equals(w);
        }

        boolean sym(String s) {
            return k == 's' && t.equals(s);
        }

        boolean name() {
            return k == 'w' || k == 'q';
        }
    }

    private static GuardException forbidden(String why) {
        return new GuardException("forbidden", why);
    }

    private static GuardException bad(String why) {
        return new GuardException("bad_sql", why);
    }

    private static List<Tok> lex(String sql) throws GuardException {
        List<Tok> out = new ArrayList<>();
        int n = sql.length();
        int i = 0;
        while (i < n) {
            char c = sql.charAt(i);
            if (c < 0x20 && c != '\t' && c != '\n' && c != '\r' && c != '\f') {
                throw forbidden("caracter de control no permitido");
            }
            if (Character.isWhitespace(c)) {
                i++;
            } else if (c == '-' && i + 1 < n && sql.charAt(i + 1) == '-') {
                while (i < n && sql.charAt(i) != '\n') i++;
            } else if (c == '/' && i + 1 < n && sql.charAt(i + 1) == '*') {
                int e = sql.indexOf("*/", i + 2);
                i = e < 0 ? n : e + 2;
            } else if (c == '\'') {
                i++;
                boolean closed = false;
                while (i < n) {
                    if (sql.charAt(i) == '\'') {
                        if (i + 1 < n && sql.charAt(i + 1) == '\'') {
                            i += 2;
                            continue;
                        }
                        closed = true;
                        i++;
                        break;
                    }
                    i++;
                }
                if (!closed) throw bad("literal sin cerrar");
                out.add(new Tok("'", 'l'));
            } else if (c == '"' || c == '`' || c == '[') {
                char close = c == '[' ? ']' : c;
                int j = i + 1;
                StringBuilder sb = new StringBuilder();
                boolean closed = false;
                while (j < n) {
                    char d = sql.charAt(j);
                    if (d == close) {
                        if (close != ']' && j + 1 < n && sql.charAt(j + 1) == close) {
                            sb.append(close);
                            j += 2;
                            continue;
                        }
                        closed = true;
                        j++;
                        break;
                    }
                    sb.append(d);
                    j++;
                }
                if (!closed) throw bad("identificador sin cerrar");
                out.add(new Tok(sb.toString().toLowerCase(Locale.ROOT), 'q'));
                i = j;
            } else if (Character.isLetter(c) || c == '_') {
                int j = i + 1;
                while (j < n && (Character.isLetterOrDigit(sql.charAt(j)) || sql.charAt(j) == '_' || sql.charAt(j) == '$')) j++;
                out.add(new Tok(sql.substring(i, j).toLowerCase(Locale.ROOT), 'w'));
                i = j;
            } else if (Character.isDigit(c)) {
                int j = i + 1;
                while (j < n && (Character.isLetterOrDigit(sql.charAt(j)) || sql.charAt(j) == '.' || sql.charAt(j) == '_')) j++;
                out.add(new Tok(sql.substring(i, j), 'n'));
                i = j;
            } else {
                out.add(new Tok(String.valueOf(c), 's'));
                i++;
            }
        }
        return out;
    }

    /** Valida y devuelve el tipo de sentencia. Lanza GuardException (forbidden / bad_sql). */
    static Kind check(String sql, int mode) throws GuardException {
        if (sql == null || sql.trim().isEmpty()) throw bad("sql vacio");
        List<Tok> toks = lex(sql);
        if (!toks.isEmpty() && toks.get(toks.size() - 1).sym(";")) toks.remove(toks.size() - 1); // un ';' final
        if (toks.isEmpty()) throw bad("sql vacio");
        for (Tok t : toks) {
            if (t.sym(";")) throw forbidden("multiples sentencias");
            if (t.k == 'w' && BANNED_ANYWHERE.contains(t.t)) throw forbidden("palabra no permitida: " + t.t);
        }
        Tok first = toks.get(0);
        if (first.k != 'w') throw bad("sentencia no reconocida");
        if (BANNED_FIRST.contains(first.t)) throw forbidden("control de transaccion no permitido");

        if (mode == QUERY) {
            if (!first.t.equals("select") && !first.t.equals("with")) throw bad("query solo acepta SELECT o WITH");
            if (first.t.equals("with")) {
                if (findDml(toks) >= 0) throw forbidden("WITH con escritura en query");
                boolean select = false;
                int depth = 0;
                for (Tok t : toks) {
                    if (t.sym("(")) depth++;
                    else if (t.sym(")")) depth--;
                    else if (depth == 0 && t.word("select")) select = true;
                }
                if (!select) throw bad("WITH sin SELECT");
            }
            return Kind.SELECT;
        }

        // ---- EXEC ----
        if (first.t.equals("select")) throw bad("use query para SELECT");
        if (first.t.equals("drop") || first.t.equals("analyze") || first.t.equals("reindex")) {
            throw forbidden("sentencia no permitida: " + first.t);
        }
        if (!EXEC_FIRST.contains(first.t)) throw bad("sentencia no permitida: " + first.t);

        int dml = 0;
        if (first.t.equals("with")) {
            dml = findDml(toks);
            if (dml < 0) throw bad("WITH sin sentencia de escritura");
        }
        String verb = toks.get(dml).t;
        if (verb.equals("create") || verb.equals("alter")) {
            checkDdl(toks, verb);
            return Kind.OTHER;
        }
        Kind kind = (verb.equals("insert") || verb.equals("replace")) ? Kind.INSERT : Kind.OTHER;
        String target = targetTable(toks, dml, verb);
        if (target == null) throw bad("falta la tabla");
        if (target.equals("raw_notifications")) {
            if (verb.equals("update") && joined(toks).equals(ALLOWED_RAW_UPDATE)) return kind;
            throw forbidden("escritura prohibida sobre raw_notifications");
        }
        if (isProtectedName(target)) throw forbidden("escritura prohibida sobre " + target);
        return kind;
    }

    /** Tablas que JS no puede escribir ni alterar: las de Java, meta y las internas de SQLite. */
    private static boolean isProtectedName(String n) {
        return n.startsWith("raw_notifications") || n.startsWith("listener_events")
                || n.equals("meta") || n.startsWith("sqlite_");
    }

    /** Indice del primer INSERT/UPDATE/DELETE/REPLACE INTO a profundidad 0, o -1. */
    private static int findDml(List<Tok> toks) {
        int depth = 0;
        for (int i = 0; i < toks.size(); i++) {
            Tok t = toks.get(i);
            if (t.sym("(")) depth++;
            else if (t.sym(")")) depth--;
            else if (depth == 0 && t.k == 'w' && (t.t.equals("insert") || t.t.equals("update") || t.t.equals("delete")
                    || (t.t.equals("replace") && i + 1 < toks.size() && toks.get(i + 1).word("into")))) {
                return i;
            }
        }
        return -1;
    }

    /** Solo se admite lo que usan las migraciones: CREATE TABLE/INDEX y ALTER TABLE ADD COLUMN, fuera de tablas protegidas. */
    private static void checkDdl(List<Tok> toks, String verb) throws GuardException {
        int n = toks.size();
        if (verb.equals("alter")) {
            if (n < 5 || !toks.get(1).word("table")) throw forbidden("ALTER no permitido");
            int i = 2;
            i = skipSchema(toks, i);
            if (i >= n || !toks.get(i).name()) throw bad("falta la tabla");
            String table = toks.get(i).t;
            if (i + 1 >= n || !toks.get(i + 1).word("add")) throw forbidden("solo ALTER TABLE ... ADD COLUMN");
            if (isProtectedName(table)) throw forbidden("DDL prohibido sobre " + table);
            return;
        }
        int i = 1;
        if (i < n && toks.get(i).word("unique")) i++;
        if (i >= n) throw bad("CREATE incompleto");
        boolean index = toks.get(i).word("index");
        boolean table = toks.get(i).word("table");
        if (!index && !table) throw forbidden("solo CREATE TABLE / CREATE INDEX");
        if (table && toks.get(1).word("unique")) throw forbidden("UNIQUE no aplica a TABLE");
        i++;
        if (i + 2 < n && toks.get(i).word("if") && toks.get(i + 1).word("not") && toks.get(i + 2).word("exists")) i += 3;
        i = skipSchema(toks, i);
        if (i >= n || !toks.get(i).name()) throw bad("falta el nombre");
        String name = toks.get(i).t;
        if (isProtectedName(name)) throw forbidden("DDL prohibido sobre " + name);
        if (index) {
            int on = i + 1;
            if (on + 1 >= n || !toks.get(on).word("on")) throw bad("CREATE INDEX sin ON");
            int j = on + 1;
            if (!toks.get(j).name()) throw bad("falta la tabla");
            String table2 = toks.get(j).t;
            if (j + 1 < n && toks.get(j + 1).sym(".")) throw forbidden("esquema no permitido");
            if (isProtectedName(table2)) throw forbidden("DDL prohibido sobre " + table2);
        }
    }

    /** Si hay "esquema." devuelve el indice tras el punto; solo se admite main. */
    private static int skipSchema(List<Tok> toks, int i) throws GuardException {
        if (i + 2 < toks.size() && toks.get(i + 1).sym(".")) {
            if (!toks.get(i).t.equals("main")) throw forbidden("esquema no permitido");
            return i + 2;
        }
        return i;
    }

    private static String targetTable(List<Tok> toks, int dml, String verb) throws GuardException {
        int i = dml + 1;
        if (verb.equals("insert") || verb.equals("replace")) {
            if (verb.equals("insert") && i < toks.size() && toks.get(i).word("or")) i += 2;
            if (i >= toks.size() || !toks.get(i).word("into")) throw bad("INSERT sin INTO");
            i++;
        } else if (verb.equals("update")) {
            if (i < toks.size() && toks.get(i).word("or")) i += 2;
        } else { // delete
            if (i >= toks.size() || !toks.get(i).word("from")) throw bad("DELETE sin FROM");
            i++;
        }
        if (i >= toks.size()) throw bad("falta la tabla");
        if (i + 2 < toks.size() && toks.get(i + 1).sym(".")) {
            if (toks.get(i + 2).name()) i += 2; // esquema.tabla
        }
        Tok name = toks.get(i);
        return name.name() ? name.t : null;
    }

    private static String joined(List<Tok> toks) {
        StringBuilder sb = new StringBuilder();
        for (Tok t : toks) {
            if (sb.length() > 0) sb.append(' ');
            sb.append(t.t);
        }
        return sb.toString();
    }
}
