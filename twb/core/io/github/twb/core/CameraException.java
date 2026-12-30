package io.github.twb.core;

import java.io.IOException;

/** Erro com uma mensagem que pode aparecer na tela. */
public class CameraException extends IOException {
    /** Código de resposta PTP, ou 0. */
    public final int code;

    public CameraException(String message) {
        this(message, 0);
    }

    public CameraException(String message, int code) {
        super(message);
        this.code = code;
    }
}
