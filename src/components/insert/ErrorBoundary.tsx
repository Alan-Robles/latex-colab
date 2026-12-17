import { Component, type ReactNode } from 'react';

/** Si un constructor falla, muestra un aviso en su lugar en vez de dejar la app en negro. */
export class BuilderErrorBoundary extends Component<{ children: ReactNode; onReset: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Error en el constructor', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="builder-crash">
        <strong>Algo falló en este editor.</strong>
        <p>Tu documento no se modificó. Puedes volver a la galería e intentarlo de nuevo.</p>
        <code>{this.state.error.message}</code>
        <button
          className="btn"
          onClick={() => {
            this.setState({ error: null });
            this.props.onReset();
          }}
        >
          Volver a la galería
        </button>
      </div>
    );
  }
}

/** Último recurso para toda la app: aviso y botón para recargar (los cambios ya están guardados). */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Error en la app', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="project-list">
        <h1>Algo falló</h1>
        <p>Tus cambios ya están guardados. Recarga la página para seguir trabajando.</p>
        <p>
          <code>{this.state.error.message}</code>
        </p>
        <button className="btn btn-primary" onClick={() => window.location.reload()}>
          Recargar
        </button>
      </div>
    );
  }
}
