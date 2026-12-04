/* Host integration for nested Tcl/Tk waits in the WebAssembly port. */
#ifndef TCL_WASM_H
#define TCL_WASM_H
#include <tcl.h>

#ifdef __cplusplus
extern "C" {
#endif

/* The callback yields one host turn and returns TCL_OK, or leaves an error
 * in interp and returns TCL_ERROR. Registration is local to the Tcl thread. */
typedef int (TclWasm_WaitProc)(Tcl_Interp *interp, ClientData clientData);
void TclWasm_SetWaitProc(TclWasm_WaitProc *proc, ClientData clientData);

/* Optional host sleep for the blocking form of after. A sleep must allow
 * time to pass without dispatching Tcl events. */
typedef int (TclWasm_SleepProc)(Tcl_Interp *interp, int ms, ClientData clientData);
void TclWasm_SetSleepProc(TclWasm_SleepProc *proc, ClientData clientData);

/* Used by full update to collect pending host input, including in busy loops. */
int TclWasm_PollUpdate(Tcl_Interp *interp, int *batch);

/* Used by vwait and tkwait. batch starts at zero for each nested wait. */
int TclWasm_WaitEvent(Tcl_Interp *interp, int *batch);

#ifdef __cplusplus
}
#endif
#endif
