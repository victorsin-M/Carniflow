// Casos compartidos de normalización de texto del catálogo.
//
// Los usan dos comprobaciones que deben dar el mismo resultado:
//  - src/utils/filtrosCatalogo.property.test.js (normalizarTexto en JS y una réplica
//    de la función SQL);
//  - supabase/diagnosticos/006_verificacion_posterior.sql (sección V9), que copia
//    esta lista como VALUES y la compara con public.normalizar_texto_catalogo.
// Si se cambia un caso aquí, hay que cambiarlo también en el script SQL.
//
// `esperado` se obtuvo aplicando a mano las reglas de public.normalizar_texto_catalogo
// (supabase/migrations/006_catalogo.sql): minúsculas, NFC, translate de vocales con
// tilde o diéresis y ç a su letra base (la ñ se conserva), y colapso de espacios,
// tabuladores, saltos de línea y U+00A0 a un solo espacio, sin espacios exteriores.
//
// Es un dominio acotado (español de México), no Unicode universal.

export const CASOS_NORMALIZACION_CATALOGO = Object.freeze(
  [
    // Vacíos
    { entrada: '', esperado: '' },
    { entrada: '   ', esperado: '' },
    { entrada: '\t \u00a0 \n', esperado: '' },
    // Vocales con tilde, grave, diéresis y circunflejo, en minúscula y mayúscula
    { entrada: 'áéíóú', esperado: 'aeiou' },
    { entrada: 'ÁÉÍÓÚ', esperado: 'aeiou' },
    { entrada: 'àèìòù', esperado: 'aeiou' },
    { entrada: 'ÀÈÌÒÙ', esperado: 'aeiou' },
    { entrada: 'äëïöü', esperado: 'aeiou' },
    { entrada: 'ÄËÏÖÜ', esperado: 'aeiou' },
    { entrada: 'âêîôû', esperado: 'aeiou' },
    { entrada: 'ÂÊÎÔÛ', esperado: 'aeiou' },
    { entrada: 'ãõ', esperado: 'ao' },
    { entrada: 'ÃÕ', esperado: 'ao' },
    // ü y ç
    { entrada: 'Pingüino', esperado: 'pinguino' },
    { entrada: 'PINGÜINO', esperado: 'pinguino' },
    { entrada: 'Çá', esperado: 'ca' },
    { entrada: 'ç', esperado: 'c' },
    // ñ: se conserva distinta de n (compuesta, mayúscula y descompuesta)
    { entrada: 'Peña', esperado: 'peña' },
    { entrada: 'PEÑA', esperado: 'peña' },
    { entrada: 'Pen\u0303a', esperado: 'peña' },
    { entrada: 'PEN\u0303A', esperado: 'peña' },
    { entrada: 'Pena', esperado: 'pena' },
    { entrada: 'ÑANDÚ', esperado: 'ñandu' },
    // Marcas combinantes que se componen con su letra (NFC) y luego pierden la tilde
    { entrada: 'a\u0301', esperado: 'a' },
    { entrada: 'U\u0308', esperado: 'u' },
    { entrada: 'Jose\u0301', esperado: 'jose' },
    // Mayúsculas y dígitos
    { entrada: 'LONGANIZA 500 G', esperado: 'longaniza 500 g' },
    { entrada: 'Costilla 2da', esperado: 'costilla 2da' },
    // Espacios: exteriores, múltiples, tabuladores, saltos de línea y U+00A0
    { entrada: '  Jamón   Serrano  ', esperado: 'jamon serrano' },
    { entrada: '  ÁRBOL   Peña ', esperado: 'arbol peña' },
    { entrada: 'a\u00a0b', esperado: 'a b' },
    { entrada: 'a\tb', esperado: 'a b' },
    { entrada: 'a\nb', esperado: 'a b' },
    { entrada: 'a\u00a0\tb', esperado: 'a b' },
    { entrada: '\t a \u00a0\t b \n', esperado: 'a b' },
    { entrada: '\u00a0Ñu\u00a0', esperado: 'ñu' },
  ].map((caso) => Object.freeze(caso)),
)
