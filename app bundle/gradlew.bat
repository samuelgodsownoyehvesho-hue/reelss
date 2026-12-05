@rem Gradle startup script for Windows
@echo off
setlocal
set APP_HOME=%~dp0
set CLASSPATH=%APP_HOME%gradle\wrapper\gradle-wrapper.jar

if not exist "%CLASSPATH%" (
  where gradle >nul 2>nul
  if %ERRORLEVEL% EQU 0 (
    gradle --project-dir "%APP_HOME%" %*
    exit /b %ERRORLEVEL%
  )
  echo ERROR: gradle\wrapper\gradle-wrapper.jar not found and system gradle is not in PATH.
  echo Open the "app bundle" folder in Android Studio or run: gradle wrapper --gradle-version 8.11.1
  exit /b 1
)

java -Xmx3072m -Dfile.encoding=UTF-8 -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
