#!/bin/sh
# Makes your Play Store upload key (once). Keep upload.jks and its password safe: you need them for every update.
# Needs Java's keytool (Mac: brew install openjdk).  Usage: sh tools/make-upload-key.sh
set -e
[ -f upload.jks ] && { echo "upload.jks already exists - not overwriting it."; exit 1; }
printf "Choose a password for the key (8+ characters): "; stty -echo 2>/dev/null || true; read PW; stty echo 2>/dev/null || true; echo
[ ${#PW} -ge 8 ] || { echo "Password too short."; exit 1; }
keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass "$PW" -keypass "$PW" -dname "CN=Calicut Bus, O=Calicut Bus, L=Kozhikode, ST=Kerala, C=IN"
echo; echo "SHA-256 of the upload key:"; keytool -list -v -keystore upload.jks -alias upload -storepass "$PW" | grep "SHA256:" | sed 's/.*SHA256: //'
base64 < upload.jks | tr -d '\n' > upload.jks.base64.txt
echo; echo "Done. Put the contents of upload.jks.base64.txt in the GitHub secret KEYSTORE_BASE64,"
echo "and the password in the secret KEYSTORE_PASSWORD. Then delete upload.jks.base64.txt; keep upload.jks backed up."
