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

/* Used by vwait and tkwait. batch starts at zero for each nested wait. */
int TclWasm_WaitEvent(Tcl_Interp *interp, int *batch);

#ifdef __cplusplus
}
#endif
#endif
