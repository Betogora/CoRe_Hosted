// The whole surface of the interpreter: text in, text out. It is linked without any import, so scripts reach nothing
// but the memory of their own instance.
#include <stdlib.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "quickjs.h"

#define EXPORT(name) __attribute__((export_name(#name))) name
#define JS_MEMORY (112 * 1024 * 1024)
#define JS_STACK (384 * 1024)

static JSContext *context;
static char *output;
static size_t output_length;
static char refusal[200];
static JSValue module_source, rejection;

// The machine has no clock; the document emulation sets the time that scripts see.
int gettimeofday(struct timeval *restrict time, void *restrict zone) { (void)zone; time->tv_sec = 1; time->tv_usec = 0; return 0; }
int clock_gettime(clockid_t clock, struct timespec *time) { (void)clock; time->tv_sec = 1; time->tv_nsec = 0; return 0; }

static void keep(JSValue value) {
  size_t length;
  const char *text = JS_ToCStringLen(context, &length, value);
  free(output);
  output = text ? malloc(length + 1) : NULL;
  output_length = output ? length : 0;
  if (output) memcpy(output, text, length);
  if (text) JS_FreeCString(context, text);
  JS_FreeValue(context, value);
}

/** Ends the instance for good: a script can neither catch nor outlive it. */
static JSValue refuse(JSContext *ctx, JSValueConst self, int count, JSValueConst *values) {
  const char *text = count ? JS_ToCString(ctx, values[0]) : NULL;
  if (text) strncpy(refusal, text, sizeof refusal - 1);
  __builtin_trap();
}

/** Runs a classic script in the global scope, where its `const` stays visible for the scripts after it, or with a second value a module. */
static JSValue evaluate(JSContext *ctx, JSValueConst self, int count, JSValueConst *values) {
  size_t length;
  const char *source = JS_ToCStringLen(ctx, &length, values[0]);
  if (!source) return JS_EXCEPTION;
  JSValue result = JS_Eval(ctx, source, length, "card", count > 1 && JS_ToBool(ctx, values[1]) ? JS_EVAL_TYPE_MODULE : JS_EVAL_TYPE_GLOBAL);
  JS_FreeCString(ctx, source);
  return result;
}

/** An imported module, whose text only the document emulation can hand over. */
static JSModuleDef *load(JSContext *ctx, const char *name, void *opaque) {
  JSValue argument = JS_NewString(ctx, name);
  JSValue text = JS_Call(ctx, module_source, JS_UNDEFINED, 1, &argument);
  JS_FreeValue(ctx, argument);
  if (JS_IsException(text)) return NULL;
  size_t length;
  const char *source = JS_ToCStringLen(ctx, &length, text);
  JS_FreeValue(ctx, text);
  if (!source) return NULL;
  JSValue module = JS_Eval(ctx, source, length, name, JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
  JS_FreeCString(ctx, source);
  if (JS_IsException(module)) return NULL;
  JSModuleDef *definition = JS_VALUE_GET_PTR(module);
  JS_FreeValue(ctx, module);
  return definition;
}

static void track(JSContext *ctx, JSValueConst promise, JSValueConst reason, bool handled, void *opaque) {
  JSValueConst values[] = { promise, reason, JS_NewBool(ctx, handled) };
  JS_FreeValue(ctx, JS_Call(ctx, rejection, JS_UNDEFINED, 3, values));
}

/** Takes the functions behind `import` and behind a promise that fails without anyone listening. */
static JSValue listen(JSContext *ctx, JSValueConst self, int count, JSValueConst *values) {
  module_source = JS_DupValue(ctx, values[0]);
  rejection = JS_DupValue(ctx, values[1]);
  JS_SetModuleLoaderFunc(JS_GetRuntime(ctx), NULL, load, NULL);
  JS_SetHostPromiseRejectionTracker(JS_GetRuntime(ctx), track, NULL);
  return JS_UNDEFINED;
}

static JSValue microtasks(JSContext *ctx, JSValueConst self, int count, JSValueConst *values) {
  JSContext *job;
  while (JS_ExecutePendingJob(JS_GetRuntime(ctx), &job) != 0) ;
  return JS_UNDEFINED;
}

char *EXPORT(allocate)(int length) { return malloc(length); }
char *EXPORT(outputStart)(void) { return output; }
int EXPORT(outputLength)(void) { return output_length; }
char *EXPORT(refusalStart)(void) { return refusal; }

/** `source` evaluates to a function that takes the natives and returns the one that `run` calls. */
int EXPORT(prepare)(const char *source, int length) {
  JSRuntime *runtime = JS_NewRuntime();
  JS_SetMemoryLimit(runtime, JS_MEMORY);
  JS_SetMaxStackSize(runtime, JS_STACK);
  context = JS_NewContext(runtime);
  JSValue setup = JS_Eval(context, source, length, "document", JS_EVAL_TYPE_GLOBAL);
  JSValue natives[] = {
    JS_NewCFunction(context, refuse, "", 1), JS_NewCFunction(context, evaluate, "", 1), JS_NewCFunction(context, microtasks, "", 0),
    JS_NewCFunction(context, listen, "", 2),
  };
  JSValue run = JS_IsException(setup) ? setup : JS_Call(context, setup, JS_UNDEFINED, 4, natives);
  if (JS_IsException(run)) { keep(JS_GetException(context)); return 0; }
  // Held here alone: scripts find no name for it.
  JS_SetContextOpaque(context, malloc(sizeof(JSValue)));
  *(JSValue *)JS_GetContextOpaque(context) = run;
  return 1;
}

/** `input` is JSON from `allocate`; cards with megabytes of script leave no room for a copy of it. */
int EXPORT(run)(char *input, int length) {
  JSValue argument = JS_ParseJSON(context, input, length, "card");
  free(input);
  JSValue result = JS_Call(context, *(JSValue *)JS_GetContextOpaque(context), JS_UNDEFINED, 1, &argument);
  int failed = JS_IsException(result);
  keep(failed ? JS_GetException(context) : result);
  return !failed;
}
