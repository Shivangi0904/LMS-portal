const { ensureGoogleSubmissionFolder, uploadFileToGoogleDrive } = require('./googleDriveService');
const { buildSubmissionFolderPath, uploadFileToOneDrive } = require('./oneDriveService');

function sanitizeName(name) {
  return name.replace(/[<>:"/\\|?*#%&{}~]+/g, '_').trim();
}

function buildStudentFolderName(studentName, rollNumber) {
  if (rollNumber) {
    return `${studentName} (${rollNumber})`;
  }

  return studentName;
}

function buildReadmeBuffer(readmeText, assignmentName, studentName) {
  const content = (readmeText || '').trim() || `README generated for ${studentName} - ${assignmentName}`;
  return Buffer.from(content, 'utf8');
}

async function uploadToGoogleDrive({ faculty, assignmentName, studentName, rollNumber, zipFile, imageFiles, readmeText }) {
  const studentFolderName = buildStudentFolderName(studentName, rollNumber);
  const { drive, folderId } = await ensureGoogleSubmissionFolder({
    user: faculty,
    assignmentName,
    studentFolderName
  });

  const zipUpload = await uploadFileToGoogleDrive({
    drive,
    folderId,
    fileName: 'project.zip',
    mimeType: zipFile.mimetype,
    buffer: zipFile.buffer
  });

  const imageUploads = [];
  for (let index = 0; index < imageFiles.length; index += 1) {
    const imageFile = imageFiles[index];
    imageUploads.push(await uploadFileToGoogleDrive({
      drive,
      folderId,
      fileName: `screenshot-${index + 1}-${sanitizeName(imageFile.originalname)}`,
      mimeType: imageFile.mimetype,
      buffer: imageFile.buffer
    }));
  }

  const readmeUpload = await uploadFileToGoogleDrive({
    drive,
    folderId,
    fileName: 'README.txt',
    mimeType: 'text/plain',
    buffer: buildReadmeBuffer(readmeText, assignmentName, studentName)
  });

  return {
    storageType: 'google',
    zipUrl: zipUpload.url,
    zipStorageKey: zipUpload.key,
    imageUrls: imageUploads.map((file) => file.previewUrl || file.url),
    imageStorageKeys: imageUploads.map((file) => file.key),
    readmeUrl: readmeUpload.url,
    readmeStorageKey: readmeUpload.key
  };
}

async function uploadToOneDrive({ faculty, assignmentName, studentName, rollNumber, zipFile, imageFiles, readmeText }) {
  const folderPath = buildSubmissionFolderPath({
    assignmentName,
    studentFolderName: buildStudentFolderName(studentName, rollNumber)
  });

  const zipUpload = await uploadFileToOneDrive({
    user: faculty,
    folderPath,
    fileName: 'project.zip',
    buffer: zipFile.buffer,
    contentType: zipFile.mimetype
  });

  const imageUploads = [];
  for (let index = 0; index < imageFiles.length; index += 1) {
    const imageFile = imageFiles[index];
    imageUploads.push(await uploadFileToOneDrive({
      user: faculty,
      folderPath,
      fileName: `screenshot-${index + 1}-${sanitizeName(imageFile.originalname)}`,
      buffer: imageFile.buffer,
      contentType: imageFile.mimetype
    }));
  }

  const readmeUpload = await uploadFileToOneDrive({
    user: faculty,
    folderPath,
    fileName: 'README.txt',
    buffer: buildReadmeBuffer(readmeText, assignmentName, studentName),
    contentType: 'text/plain'
  });

  return {
    storageType: 'onedrive',
    zipUrl: zipUpload.url,
    zipStorageKey: zipUpload.key,
    imageUrls: imageUploads.map((file) => file.previewUrl || file.url),
    imageStorageKeys: imageUploads.map((file) => file.key),
    readmeUrl: readmeUpload.url,
    readmeStorageKey: readmeUpload.key
  };
}

async function uploadSubmissionAssets({ faculty, assignmentName, studentName, rollNumber, zipFile, imageFiles, readmeText }) {
  const preferredStorage = faculty.selectedStorage;

  if (preferredStorage === 'google') {
    if (!faculty.googleDrive?.connected) {
      throw new Error('Selected storage provider Google Drive is not connected');
    }

    return uploadToGoogleDrive({
      faculty,
      assignmentName,
      studentName,
      rollNumber,
      zipFile,
      imageFiles,
      readmeText
    });
  }

  if (preferredStorage === 'onedrive') {
    if (!faculty.oneDrive?.connected) {
      throw new Error('Selected storage provider OneDrive is not connected');
    }

    return uploadToOneDrive({
      faculty,
      assignmentName,
      studentName,
      rollNumber,
      zipFile,
      imageFiles,
      readmeText
    });
  }

  throw new Error('Please connect a storage provider');
}

module.exports = {
  uploadSubmissionAssets,
  uploadToGoogleDrive,
  uploadToOneDrive
};
